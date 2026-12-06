// Outils partagés : code famille + appel Gemini (offre gratuite).
export function checkPin(req, res) {
  const pin = process.env.APP_PIN;
  if (pin && req.headers['x-pin'] !== pin) {
    res.status(401).json({ error: 'Code famille incorrect' });
    return false;
  }
  return true;
}

const API = 'https://generativelanguage.googleapis.com/v1beta';
let models = null;

// Modèles "flash" proposés à cette clé, du plus récent au plus ancien (Google renomme souvent ses modèles).
async function listModels(key) {
  if (models) return models;
  const r = await fetch(`${API}/models?pageSize=1000`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Gemini ${r.status} : ${(await r.text()).slice(0, 200)}`);
  const names = ((await r.json()).models || [])
    .filter(m => m.supportedGenerationMethods?.includes('generateContent'))
    .map(m => m.name.replace('models/', ''));
  const ver = n => parseFloat(n.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] || 0);
  const tri = l => l.sort((a, b) => ver(b) - ver(a));
  const stables = tri(names.filter(n => /^gemini-[\d.]+-flash(-latest)?$/.test(n)));
  const lite = tri(names.filter(n => /^gemini-[\d.]+-flash-lite(-latest)?$/.test(n)));
  models = [...new Set([...stables.slice(0, 2), 'gemini-flash-latest', ...lite.slice(0, 1)])];
  return models;
}
export async function modeles() { return listModels(process.env.GEMINI_API_KEY); }

// JSON de l'IA parfois abîmé (virgule en trop, texte autour, commentaire) : on le répare avant d'abandonner.
function lireJSON(txt) {
  let t = String(txt).replace(/^\s*```(?:json)?\s*|```\s*$/g, '').trim();
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  t = t.replace(/,\s*([}\]])/g, '$1').replace(/^\s*\/\/.*$/gm, '').replace(/[\u201c\u201d](?=\s*:)/g, '"');
  try { return JSON.parse(t); } catch (e) { const x = new Error('Réponse illisible de Gemini'); x.status = 'json'; throw x; }
}

// Un appel à un modèle. Réflexion réduite au minimum : sinon certains modèles dépassent la limite de 60 s.
async function call(model, key, parts, { json, temperature }, ms, think = true) {
  const generationConfig = { temperature, ...(json && { responseMimeType: 'application/json' }) };
  if (think) generationConfig.thinkingConfig = /gemini-2\./.test(model) ? { thinkingBudget: 0 } : { thinkingLevel: 'low' };
  const r = await fetch(`${API}/models/${model}:generateContent`, {
    method: 'POST', signal: AbortSignal.timeout(ms),
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig }),
  });
  if (!r.ok) {
    const msg = await r.text();
    if (think && r.status === 400 && /think/i.test(msg)) return call(model, key, parts, { json, temperature }, ms, false);
    const e = new Error(`Gemini ${r.status} (${model}) : ${msg.slice(0, 200)}`); e.status = r.status; throw e;
  }
  const d = await r.json();
  const u = d.usageMetadata || {};   // jetons facturés : entrée, sortie, réflexion
  console.log('jetons', model, 'entrée', u.promptTokenCount || 0, '| sortie', u.candidatesTokenCount || 0, '| réflexion', u.thoughtsTokenCount || 0);
  const txt = d.candidates?.[0]?.content?.parts?.filter(p => !p.thought).map(p => p.text || '').join('') || '';
  return json ? lireJSON(txt) : txt;
}

// Essaie le modèle le plus récent puis bascule sur un autre si trop lent, saturé ou retiré (en restant sous 60 s).
export async function gemini(parts, { json = true, temperature = 0.7 } = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY manquante');
  const env = process.env.GEMINI_MODEL;
  const liste = [...new Set([...(env && env !== 'auto' ? [env] : []), ...(await listModels(key))])];
  const fin = Date.now() + 54000;
  let err;
  for (const model of liste) {
    const reste = fin - Date.now();
    if (reste < 8000) break;
    try { console.log('gemini', model); return await call(model, key, parts, { json, temperature }, reste); }   // tout le temps restant : un modèle lent mais qui répond vaut mieux qu'un abandon
    catch (e) {
      err = e; console.warn('gemini échec', model, e.name, String(e.message).slice(0, 150));
      if (e.status === 401 || e.status === 403 || e.name === 'TimeoutError' || e.name === 'AbortError') break;   // clé refusée, ou plus le temps d'essayer un autre modèle
      if (e.status === 503 || e.status === 429) await new Promise(ok => setTimeout(ok, 1500));
    }
  }
  if (err?.status === 401 || err?.status === 403) throw new Error('Clé Gemini refusée (403) : il faut en créer une nouvelle');
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') throw new Error('Gemini trop lent : réessaie dans un instant');
  if (err?.status === 503 || err?.status === 429) throw new Error('Gemini est débordé en ce moment : réessaie dans quelques minutes');
  if (err?.status === 'json') throw new Error('Gemini a mal répondu : réessaie');
  throw err || new Error('Gemini indisponible');
}
