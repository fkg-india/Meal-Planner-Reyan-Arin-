#!/usr/bin/env python3
"""
ingest_and_index_knn.py

Reads a JSONL of recipe documents, creates text blobs, computes sentence-transformer
embeddings, saves embeddings and metadata, and fits + saves a NearestNeighbors (KNN)
vector index.

Usage:
    python ingest_and_index_knn.py --data_path recipes.jsonl \
        --emb_model all-MiniLM-L6-v2 --emb_out embeddings.npy \
        --meta_out recipes_meta.json --knn_out knn_model.joblib \
        --n_neighbors 10 --batch_size 128 --device auto
"""

import argparse
import json
import os
import sys
from typing import List, Dict, Any, Optional

import numpy as np
import joblib
from sklearn.neighbors import NearestNeighbors

try:
    from sentence_transformers import SentenceTransformer
except Exception as e:
    print("Error importing sentence_transformers. Install with: pip install sentence-transformers")
    raise e


def load_docs(path: str) -> List[Dict[str, Any]]:
    docs: List[Dict[str, Any]] = []
    with open(path, "r", encoding="utf-8") as f:
        for i, line in enumerate(f, start=1):
            line = line.strip()
            if not line:
                continue
            try:
                docs.append(json.loads(line))
            except json.JSONDecodeError:
                print(f"Warning: skipping malformed JSON on line {i}", file=sys.stderr)
                continue
    return docs


def make_text_blob(d: Dict[str, Any]) -> str:
    parts: List[str] = []
    name = d.get("name") or d.get("title") or d.get("id") or ""
    if name:
        parts.append(str(name))

    if d.get("ingredients"):
        try:
            parts.append("Ingredients: " + ", ".join(d.get("ingredients")))
        except Exception:
            parts.append("Ingredients: " + str(d.get("ingredients")))

    if d.get("ingredient_description"):
        parts.append("Ingredient details: " + str(d.get("ingredient_description")))

    if d.get("instructions"):
        parts.append("Instructions: " + str(d.get("instructions")))

    if d.get("cuisine"):
        parts.append("Cuisine: " + str(d.get("cuisine")))

    if d.get("course"):
        parts.append("Course: " + str(d.get("course")))

    return "\n".join([p for p in parts if p])


def encode_texts(model: SentenceTransformer,
                 texts: List[str],
                 batch_size: int = 64,
                 show_progress_bar: bool = True) -> np.ndarray:

    embs_list = []
    n = len(texts)
    for i in range(0, n, batch_size):
        batch = texts[i: i + batch_size]
        enc = model.encode(batch, show_progress_bar=False, convert_to_numpy=True)
        embs_list.append(enc)
        if show_progress_bar:
            print(f"Encoded {min(i + batch_size, n)}/{n} texts", end="\r", file=sys.stderr)
    embs = np.vstack(embs_list).astype("float32")
    if show_progress_bar:
        print("", file=sys.stderr)
    return embs


def build_and_save_index(embs: np.ndarray, n_neighbors: int, knn_out: str):
    knn = NearestNeighbors(n_neighbors=n_neighbors, metric='cosine', algorithm='brute')
    knn.fit(embs)
    joblib.dump(knn, knn_out)
    print(f"Saved KNN model to {knn_out}")


def save_meta_and_embeddings(meta: List[Dict[str, Any]], emb_out: str, meta_out: str, embs: np.ndarray):
    np.save(emb_out, embs)
    print(f"Saved embeddings to {emb_out} (shape={embs.shape})")

    with open(meta_out, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2, ensure_ascii=False)
    print(f"Saved metadata to {meta_out} (count={len(meta)})")


def infer_device(device_arg: str) -> str:
    if device_arg.lower() in ("cpu", "auto"):
        if device_arg.lower() == "auto":
            try:
                import torch
                use_cuda = torch.cuda.is_available()
            except Exception:
                use_cuda = False
            return "cuda" if use_cuda else "cpu"
        return "cpu"
    if device_arg.lower() in ("cuda", "gpu"):
        return "cuda"
    return device_arg


def main(argv: Optional[List[str]] = None):
    parser = argparse.ArgumentParser(description="Create embeddings and KNN index from recipes JSONL")
    parser.add_argument("--data_path", type=str, required=True, help="Path to input JSONL file")
    parser.add_argument("--emb_model", type=str, default="all-MiniLM-L6-v2", help="SentenceTransformers model name")
    parser.add_argument("--emb_out", type=str, default="embeddings.npy", help="Output .npy file for embeddings")
    parser.add_argument("--meta_out", type=str, default="recipes_meta.json", help="Output JSON file for metadata")
    parser.add_argument("--knn_out", type=str, default="knn_model.joblib", help="Output joblib file for KNN model")
    parser.add_argument("--n_neighbors", type=int, default=10, help="n_neighbors for NearestNeighbors")
    parser.add_argument("--batch_size", type=int, default=128, help="Batch size for encoding")
    parser.add_argument("--device", type=str, default="auto", help="Device for encoder ('auto', 'cpu', 'cuda')")
    parser.add_argument("--force", action="store_true", help="Overwrite outputs if they exist")
    args = parser.parse_args(argv)

    for out in (args.emb_out, args.meta_out, args.knn_out):
        if os.path.exists(out) and not args.force:
            print(f"Error: output file {out} exists. Use --force to overwrite.", file=sys.stderr)
            sys.exit(1)

    print("Loading documents...")
    docs = load_docs(args.data_path)
    if not docs:
        print("No documents loaded. Exiting.", file=sys.stderr)
        sys.exit(1)
    print(f"Loaded {len(docs)} documents.")

    print("Building text blobs...")
    texts = [make_text_blob(d) for d in docs]

    device = infer_device(args.device)
    print(f"Loading embedding model '{args.emb_model}' on device '{device}'...")
    model = SentenceTransformer(args.emb_model, device=device)

    print("Encoding texts...")
    embs = encode_texts(model, texts, batch_size=args.batch_size, show_progress_bar=True)

    meta = []
    for d in docs:
        title = d.get("name") or d.get("title") or d.get("id")
        meta.append({"id": d.get("id"), "title": title, "raw": d})

    save_meta_and_embeddings(meta, args.emb_out, args.meta_out, embs)
    build_and_save_index(embs, n_neighbors=args.n_neighbors, knn_out=args.knn_out)

    print("Done. Created:", args.emb_out, args.meta_out, args.knn_out)


if __name__ == "__main__":
    main()
