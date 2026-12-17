// Count tokens for the current task. Only numbers are kept, never prompts,
// answers or screen data. Providers report running totals per thread, so add
// up the differences. A repeated or late report must not count twice.
const budgets = [0, 100000, 200000, 400000];
const defaultBudget = 200000;
const tokenBudget = (value) =>
  budgets.includes(value) ? value : defaultBudget;
const fields = ["total", "input", "cached", "output"];
const empty = () => ({ total: 0, input: 0, cached: 0, output: 0 });
const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

// inputTokens already contains cachedInputTokens.
function codexUsage(total) {
  if (!total || typeof total !== "object") return null;
  return {
    total: count(total.totalTokens),
    input: count(total.inputTokens),
    cached: count(total.cachedInputTokens),
    output: count(total.outputTokens),
  };
}
// Claude reports cached, newly cached and uncached input separately.
function claudeUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  const cached = count(usage.cache_read_input_tokens);
  const input =
    count(usage.input_tokens) +
    count(usage.cache_creation_input_tokens) +
    cached;
  const output = count(usage.output_tokens);
  return { total: input + output, input, cached, output };
}

class Usage {
  constructor(notify = () => {}, limit = defaultBudget) {
    this.notify = notify;
    this.limit = limit;
    this.threads = new Map();
    this.clear();
  }
  clear() {
    this.main = empty();
    this.helpers = empty();
    this.spent = 0;
    this.notify(null);
  }
  // A new task starts at zero. Thread totals stay, they keep counting.
  begin() {
    this.clear();
  }
  // Continue allows one more budget and keeps the numbers for the whole task.
  grant() {
    this.spent = 0;
  }
  update(role, thread, totals) {
    if (!totals || !thread) return;
    const last = this.threads.get(thread) ?? empty();
    const bucket = role === "main" ? this.main : this.helpers;
    for (const key of fields) {
      const added = Math.max(0, totals[key] - last[key]);
      bucket[key] += added;
      if (key === "total") this.spent += added;
    }
    this.threads.set(thread, { ...totals });
    this.notify(this.snapshot());
  }
  snapshot() {
    return {
      main: { ...this.main },
      helpers: { ...this.helpers },
      spent: this.spent,
      limit: this.limit,
    };
  }
  get over() {
    return this.limit > 0 && this.spent >= this.limit;
  }
  // Helpers and automatic retries only get the first half of the budget.
  get extras() {
    return !this.limit || this.spent < this.limit / 2;
  }
  check() {
    if (this.over)
      throw Error(
        "Paused · Token budget reached. “Continue” allows another budget.",
      );
  }
}
module.exports = {
  Usage,
  codexUsage,
  claudeUsage,
  tokenBudget,
  budgets,
  defaultBudget,
};
