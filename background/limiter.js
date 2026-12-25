// Controle de cota e ritmo das requisições ao CSFloat. A cota da API (e não a velocidade) é o gargalo,
// então o limitador combina quatro proteções:
//  1. Cota informada pelo próprio CSFloat (x-ratelimit-limit/remaining/reset): reserva de segurança —
//     ao chegar nela, para até o reset. Abaixo de 20% da cota, espaça as requisições (até 4 s cada).
//  2. Trava local por hora (configurável), útil se os cabeçalhos faltarem ou forem mal interpretados.
//  3. Semáforo de concorrência + espaçamento mínimo entre requisições.
//  4. HTTP 429: pausa até o reset/Retry-After ou, sem isso, backoff progressivo (30 s … 10 min).
// O estado é persistido em chrome.storage.local (sobrevive ao service worker dormir e ao fechar o Chrome:
// a cota do servidor continua correndo mesmo com o navegador fechado).
import { ApiError } from './csfloat-api.js';

const GAP_MS = 300;
const PACE_BELOW = 0.2;      // só espaça quando resta menos de 20% da cota
const MAX_PACING_MS = 4_000; // mais que isso, a página parece travada
const BASE_BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 10 * 60_000;
const HOUR = 3_600_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Limiter {
  active = 0;
  waiters = [];
  nextStart = 0;
  loaded = null;
  constructor(key) { this.key = key; }
  state = { pausedUntil: 0, level: 0, limit: null, remaining: null, resetAt: null, history: [] };

  #load() {
    return (this.loaded ??= (async () => {
      try {
        const o = (await chrome.storage.local.get(this.key))[this.key];
        if (o) this.state = { ...this.state, ...o, history: Array.isArray(o.history) ? o.history : [] };
      } catch { /* ignore */ }
    })());
  }
  #persist() { try { chrome.storage.local.set({ [this.key]: this.state }); } catch { /* ignore */ } }

  #reserve() { return this.state.limit ? Math.max(3, Math.ceil(this.state.limit * 0.05)) : 3; }

  #check(maxPerHour) {
    const now = Date.now(), st = this.state;
    st.history = st.history.filter((t) => t > now - HOUR);
    if (st.resetAt && st.resetAt <= now) { st.remaining = st.limit; st.resetAt = null; } // janela renovada
    if (now < st.pausedUntil) throw new ApiError('paused', 'API pausada por limite de requisições', { retryAt: st.pausedUntil });
    if (st.history.length >= maxPerHour) {
      throw new ApiError('budget', 'Limite local de requisições por hora atingido', { retryAt: st.history[st.history.length - maxPerHour] + HOUR });
    }
    if (st.limit && st.remaining !== null && st.resetAt && st.remaining <= this.#reserve()) {
      throw new ApiError('budget', 'Cota de requisições do CSFloat quase esgotada', { retryAt: st.resetAt });
    }
  }

  // Abaixo de 20% da cota, distribui o que resta até o reset.
  #pacing() {
    const { limit, remaining, resetAt } = this.state, now = Date.now();
    if (!(limit && remaining !== null && resetAt && resetAt > now) || remaining > limit * PACE_BELOW) return 0;
    return Math.min(MAX_PACING_MS, (resetAt - now) / Math.max(1, remaining - this.#reserve()));
  }

  #absorb(rate) {
    if (!rate) return;
    if (rate.limit) this.state.limit = rate.limit;
    if (rate.remaining !== null && rate.remaining !== undefined) this.state.remaining = rate.remaining;
    if (rate.resetAt) this.state.resetAt = rate.resetAt;
  }

  #onRateLimit(e) {
    const st = this.state;
    if (Date.now() < st.pausedUntil) return; // várias respostas 429 simultâneas contam como uma só
    st.level++;
    let until;
    if (e.rate && e.rate.resetAt) until = e.rate.resetAt;
    else if (e.retryAfterMs !== undefined) until = Date.now() + e.retryAfterMs;
    else until = Date.now() + Math.min(BASE_BACKOFF_MS * 2 ** (st.level - 1), MAX_BACKOFF_MS);
    st.pausedUntil = Math.min(Math.max(until, Date.now() + 5_000), Date.now() + HOUR);
    st.remaining = 0;
  }

  async #acquire(max) { while (this.active >= max) await new Promise((r) => this.waiters.push(r)); this.active++; }
  #release() { this.active--; const w = this.waiters.shift(); if (w) w(); }

  async run(fn, { max = 2, maxPerHour = 150 } = {}) {
    await this.#load();
    this.#check(maxPerHour);
    await this.#acquire(max);
    try {
      this.#check(maxPerHour);
      const gap = Math.max(GAP_MS, this.#pacing());
      const wait = Math.max(0, this.nextStart - Date.now());
      this.nextStart = Math.max(Date.now(), this.nextStart) + gap;
      if (wait) await sleep(wait);
      this.#check(maxPerHour);
      this.state.history.push(Date.now()); // conta a requisição antes de enviá-la
      const r = await fn();
      this.#absorb(r && r.rate);
      if (this.state.level && Date.now() >= this.state.pausedUntil) this.state.level = 0;
      return r;
    } catch (e) {
      if (e && e.rate) this.#absorb(e.rate);
      if (e instanceof ApiError && e.kind === 'rate_limit') this.#onRateLimit(e);
      throw e;
    } finally {
      this.#release();
      this.#persist();
    }
  }

  async snapshot() {
    await this.#load();
    const now = Date.now(), st = this.state;
    return {
      limit: st.limit, remaining: st.resetAt && st.resetAt <= now ? st.limit : st.remaining, resetAt: st.resetAt,
      usedLastHour: st.history.filter((t) => t > now - HOUR).length, pausedUntil: st.pausedUntil > now ? st.pausedUntil : 0
    };
  }
  get pausedUntil() { return this.state.pausedUntil; }
}

export const limiter = new Limiter('ffLimiter');
export const salesLimiter = new Limiter('ffLimiterSales'); // histórico de vendas: cota separada no CSFloat
