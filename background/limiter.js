// Controle de cota do CSFloat. Uma instância por fila, porque as cotas são separadas:
//   anúncios : 200 por hora na conta. É a escassa.
//   vendas   : 500 por dia na conta; respostas que vêm do cache público do CSFloat não descontam.
// O uso automático para bem antes do limite; o que sobra fica reservado para os cliques do usuário.
// Estado em chrome.storage.local, salvo ANTES de cada envio: o contador do servidor não zera quando o service worker dorme.
import { ApiError } from './csfloat-api.js';

const HOUR = 3600e3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Limiter {
  active = 0;
  waiters = [];
  nextStart = 0;
  loaded = null;
  state = { auto: [], manual: [], limit: null, remaining: null, resetAt: null, pausedUntil: 0, level: 0, last429: 0 };

  /** cfg: { max, gap, slow: {max, gap}, autoReserve, manualReserve, autoPerHour, totalPerHour, blind: {auto, total}, pauses } */
  constructor(key, cfg) { this.key = key; this.cfg = cfg; }

  #load() {
    return (this.loaded ??= (async () => {
      try {
        const o = (await chrome.storage.local.get(this.key))[this.key];
        if (o && Array.isArray(o.auto) && Array.isArray(o.manual)) this.state = { ...this.state, ...o };
      } catch { /* começa do zero */ }
    })());
  }
  async #persist() { try { await chrome.storage.local.set({ [this.key]: this.state }); } catch { /* ignore */ } }

  #recent429() { return Date.now() - this.state.last429 < HOUR; }

  // others = pedidos já enviados cuja resposta ainda não atualizou a cota.
  #check({ manual, autoPerHour }, others) {
    const now = Date.now(), st = this.state, c = this.cfg;
    if (Math.max(0, st.last429, ...st.auto, ...st.manual) > now + 60e3) { // o relógio do PC estava adiantado e foi corrigido
      Object.assign(st, { auto: [], manual: [], remaining: null, resetAt: null, pausedUntil: 0, last429: 0 });
      this.nextStart = 0;
    }
    st.auto = st.auto.filter((t) => t > now - HOUR);
    st.manual = st.manual.filter((t) => t > now - HOUR);
    if (st.resetAt && st.resetAt <= now) { st.remaining = null; st.resetAt = null; } // janela renovada
    if (now < st.pausedUntil) throw new ApiError('paused', 'Pausado por limite de requisições', { retryAt: st.pausedUntil });
    const reserve = manual ? c.manualReserve : c.autoReserve;
    if (st.remaining !== null && st.remaining - others <= reserve) {
      throw new ApiError('budget', 'Reserva de cota atingida', { retryAt: st.resetAt ?? now + HOUR / 4 });
    }
    const blind = st.remaining === null && st.limit === null && c.blind; // o servidor nunca informou a cota
    const wait = (list, cap) => { if (list.length >= cap) throw new ApiError('budget', 'Trava local por hora atingida', { retryAt: [...list].sort((a, b) => a - b)[list.length - cap] + HOUR }); };
    if (!manual) {
      let cap = Math.min(autoPerHour ?? c.autoPerHour, blind ? c.blind.auto : Infinity);
      if (this.#recent429()) cap = Math.min(cap, Math.floor(c.autoPerHour / 2));
      wait(st.auto, cap);
    }
    wait([...st.auto, ...st.manual], blind ? c.blind.total : c.totalPerHour);
  }

  #absorb(rate) {
    if (!rate) return;
    const st = this.state;
    if (rate.limit) st.limit = rate.limit;
    if (rate.remaining === null || rate.remaining === undefined) return;
    const resetAt = rate.resetAt ?? st.resetAt ?? Date.now() + HOUR; // sem horário: supõe janela de 1 h
    const same = st.resetAt !== null && Math.abs(resetAt - st.resetAt) < 5000;
    // Respostas simultâneas chegam fora de ordem: dentro da mesma janela vale a menor.
    st.remaining = same && st.remaining !== null ? Math.min(st.remaining, rate.remaining) : rate.remaining;
    st.resetAt = resetAt;
  }

  #on429(e) {
    const st = this.state, now = Date.now();
    if (now < st.pausedUntil) return; // várias respostas 429 simultâneas contam como uma só
    const first = !this.#recent429(), left = e.rate?.remaining ?? 0;
    let until;
    // Rajada: ainda há cota e o servidor disse quanto esperar. Senão espera a renovação; na dúvida, pausas crescentes.
    if (first && left > 0 && e.retryAfterMs !== undefined) until = now + Math.max(5000, e.retryAfterMs);
    else if (this.cfg.pauses) until = now + Math.max(e.retryAfterMs ?? 0, this.cfg.pauses[first ? 0 : Math.min(st.level, this.cfg.pauses.length - 1)]);
    else until = Math.max(now + 60e3, e.rate?.resetAt ?? now + Math.max(HOUR / 4, e.retryAfterMs ?? 0));
    st.level = first ? 1 : st.level + 1;
    st.last429 = now;
    st.pausedUntil = Math.min(until, now + HOUR);
  }

  async #acquire(max) { while (this.active >= max) await new Promise((r) => this.waiters.push(r)); this.active++; }
  #release() { this.active--; const w = this.waiters.shift(); if (w) w(); }

  /** o: { manual, max, autoPerHour }. fn() devolve um objeto com `rate` (ou null). */
  async run(fn, o = {}) {
    await this.#load();
    this.#check(o, this.active); // recusa logo, sem entrar na fila
    const pace = this.#recent429() && this.cfg.slow ? this.cfg.slow : { max: o.max ?? this.cfg.max, gap: this.cfg.gap };
    await this.#acquire(pace.max);
    try {
      const wait = Math.max(0, this.nextStart - Date.now());
      this.nextStart = Math.max(Date.now(), this.nextStart) + pace.gap;
      if (wait) await sleep(wait);
      this.#check(o, this.active - 1); // a cota pode ter acabado enquanto esperava a vez
      (o.manual ? this.state.manual : this.state.auto).push(Date.now()); // conta antes de enviar
      await this.#persist();
      const r = await fn();
      this.#absorb(r && r.rate);
      return r;
    } catch (e) {
      if (e && e.rate) this.#absorb(e.rate);
      if (e instanceof ApiError && e.kind === 'rate_limit') { this.#on429(e); e.retryAt = this.state.pausedUntil; }
      throw e;
    } finally {
      this.#release();
      this.#persist();
    }
  }

  async snapshot() {
    await this.#load();
    const now = Date.now(), st = this.state, live = !st.resetAt || st.resetAt > now, n = (a) => a.filter((t) => t > now - HOUR).length;
    return { limit: st.limit, remaining: live ? st.remaining : st.limit, resetAt: live ? st.resetAt : null, auto: n(st.auto), manual: n(st.manual),
      pausedUntil: st.pausedUntil > now ? st.pausedUntil : 0 };
  }
}

export const limiter = new Limiter('ffLimiter8', { max: 2, gap: 300, autoReserve: 50, manualReserve: 10, autoPerHour: 150, totalPerHour: 190, blind: { auto: 100, total: 150 } });
export const salesLimiter = new Limiter('ffLimiterSales8', { max: 3, gap: 150, slow: { max: 2, gap: 300 }, autoReserve: 75, manualReserve: 10,
  autoPerHour: 600, totalPerHour: 700, pauses: [2 * 60e3, 10 * 60e3, 30 * 60e3] });
