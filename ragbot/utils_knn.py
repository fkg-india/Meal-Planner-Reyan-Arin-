# utils_knn.py
import json
import numpy as np
from sentence_transformers import SentenceTransformer
import joblib
import re

META_FILE = "recipes_meta.json"
EMB_FILE = "embeddings.npy"
KNN_FILE = "knn_model.joblib"
EMB_MODEL = "all-MiniLM-L6-v2"

_local_model = None
_meta = None
_embs = None
_knn = None


def load_all():
    """Lazy-load embeddings, metadata, model, knn index."""
    global _local_model, _meta, _embs, _knn

    if _local_model is None:
        _local_model = SentenceTransformer(EMB_MODEL, device="cpu")

    if _meta is None:
        with open(META_FILE, "r", encoding="utf-8") as f:
            _meta = json.load(f)

    if _embs is None:
        _embs = np.load(EMB_FILE)

    if _knn is None:
        _knn = joblib.load(KNN_FILE)

    return _local_model, _meta, _embs, _knn


def embed(text: str):
    model, _, _, _ = load_all()
    emb = model.encode([text], convert_to_numpy=True)[0]
    return emb.astype("float32")


def retrieve(query: str, k: int = 6):
    model, meta, embs, knn = load_all()

    q = embed(query).reshape(1, -1)
    dist, idx = knn.kneighbors(q, n_neighbors=k)

    results = []
    for d, i in zip(dist[0], idx[0]):
        score = float(1 - d)  # cosine → similarity
        entry = meta[int(i)]
        results.append({
            "meta": entry,
            "score": score
        })
    return results


def build_prompt(user_profile: dict, user_query: str, retrieved: list) -> str:
    profile_str = "\n".join([f"{k}: {v}" for k, v in user_profile.items()]) or "(none provided)"

    ctx = "\n".join([
        (
            f"- {r['meta']['title']} "
            f"| kcal={r['meta'].get('kcal')} "
            f"| protein={r['meta'].get('protein')} "
            f"| score={r['score']:.3f}"
        )
        for r in retrieved
    ])

    return f"""
You are a nutrition recommender assistant.

User profile:
{profile_str}

User query:
{user_query}

Candidate recipes (top results):
{ctx}

Constraints (always obey):
- Respect diet preference.
- Avoid listed allergens.
- Aim for the target kcal.
- Prioritize protein.
- Use ONLY the retrieved candidate recipes as sources.
- Output must follow the exact format.

Output format (strict):
Title:
Serving:
Estimated kcal:
Estimated protein:
Ingredients:
Instructions:
Source candidates used:
""".strip()


def verify_nutrition(result_text: str, retrieved: list):
    """Check for closest match and diff from known kcal/protein."""
    result_text_lower = result_text.lower()

    for r in retrieved:
        title = r["meta"].get("title", "")
        if title and title.lower() in result_text_lower:

            kcal_match = re.search(r"Estimated kcal[:\s]*([0-9]+)", result_text)
            prot_match = re.search(r"Estimated protein[:\s]*([0-9]+(?:\.[0-9]+)?)", result_text)

            parsed_kcal = int(kcal_match.group(1)) if kcal_match else None
            parsed_prot = float(prot_match.group(1)) if prot_match else None

            diffs = {}

            if parsed_kcal is not None and r["meta"].get("kcal") is not None:
                diffs["kcal_diff"] = parsed_kcal - int(r["meta"]["kcal"])

            if parsed_prot is not None and r["meta"].get("protein") is not None:
                diffs["protein_diff"] = parsed_prot - float(r["meta"]["protein"])

            return {
                "matched_candidate": title,
                "parsed_kcal": parsed_kcal,
                "parsed_protein": parsed_prot,
                "diffs": diffs,
            }

    return {"matched_candidate": None}
