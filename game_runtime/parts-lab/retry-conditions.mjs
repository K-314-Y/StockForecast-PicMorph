export const validScenarioToken = token => typeof token==='string' && token.length===19 && /^v1_[0-9a-f]{16}$/.test(token);

export function readRetryConditions(params) {
  function single(key) {
    const values=params.getAll(key);
    return values.length===1 ? values[0] : null;
  }
  function integer(key,max) {
    const raw=single(key);
    const n=Number(raw);
    return Number.isInteger(n) && n>=1 && n<=max && String(n)===raw ? n : null;
  }
  const scenario_token=single('scenario_token'),amount=integer('amount',10000),leverage=integer('leverage',25);
  return validScenarioToken(scenario_token) && amount && leverage ? {scenario_token,amount,leverage} : null;
}
