/**
 * The call's transcript in the order things were said. Pure.
 *
 * The engine reports the agent's words when its answer is done and the customer's words when transcription
 * finishes, which can be after the agent has started answering. Each turn takes its place when it starts
 * (`reserve`), and its text arrives later (`fill`), so the order is the order of speech, not of arrival.
 */
export class Transcript {
  #turns = [];
  #byId = new Map();

  reserve(id, role) {
    if (!id || this.#byId.has(id)) return;
    const turn = { id, role, text: '' };
    this.#byId.set(id, turn);
    this.#turns.push(turn);
  }

  fill(id, role, text) {
    if (!this.#byId.has(id)) this.reserve(id, role);
    const turn = this.#byId.get(id);
    turn.text = `${turn.text ? `${turn.text} ` : ''}${String(text ?? '').trim()}`.trim();
  }

  /** The agent was cut off: keep only what was heard (the engine's own estimate). */
  truncate(id, text) {
    const turn = this.#byId.get(id);
    if (turn && text != null) turn.text = String(text).trim();
  }

  /** What RankScope stores: `[{ role, text }]`, empty turns dropped. */
  toJSON() {
    return this.#turns.filter((turn) => turn.text).map(({ role, text }) => ({ role, text }));
  }

  get customerSpoke() {
    return this.#turns.some((turn) => turn.role === 'customer' && turn.text);
  }
}
