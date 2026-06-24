// scripts/test-usda.mjs
import "./_net.mjs"; // <-- must be first so the dispatcher is set before the first fetch

const { USDA_API_KEY, OPENAI_API_KEY } = process.env;
console.log("OPENAI?", !!OPENAI_API_KEY, "USDA?", !!USDA_API_KEY);

const q = "onion, raw";
const url = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${USDA_API_KEY}&query=${encodeURIComponent(q)}&pageSize=1`;

try {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  console.log("status", res.status);
  const data = await res.json();
  const first = data?.foods?.[0];
  console.log("first.description:", first?.description);
  console.log("first.fdcId:", first?.fdcId);
} catch (e) {
  console.error("TEST ERROR:", e);
}
