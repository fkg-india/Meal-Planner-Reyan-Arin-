import os
from flask import Flask, request, jsonify
from flask_cors import CORS
from dotenv import load_dotenv
from openai import OpenAI

from utils_knn import retrieve, build_prompt, verify_nutrition

load_dotenv()

app = Flask(__name__)
CORS(app)

OPENAI_KEY = os.getenv("OPENAI_API_KEY")
if not OPENAI_KEY:
  print("Warning: OPENAI_API_KEY not set. /chat endpoint will fail when calling OpenAI.")

client = OpenAI(api_key=OPENAI_KEY) if OPENAI_KEY else None
CHAT_MODEL = "gpt-4.1-mini"  


@app.route("/retrieve_only", methods=["POST", "OPTIONS"])
def retrieve_only():
  if request.method == "OPTIONS":

    return jsonify({"ok": True}), 200

  body = request.get_json(silent=True) or {}
  user_query = body.get("query", "")
  k = body.get("k", 6)

  if not isinstance(user_query, str) or not user_query.strip():
    return jsonify({"ok": False, "error": "Missing or empty 'query'"}), 400

  try:
    k = int(k)
  except Exception:
    k = 6

  try:
    retrieved = retrieve(user_query, k=k)
  except Exception as e:
    return jsonify({"ok": False, "error": f"Retrieval failed: {repr(e)}"}), 500


  return jsonify({"ok": True, "retrieved": retrieved}), 200



@app.route("/verify_only", methods=["POST", "OPTIONS"])
def verify_only():
  if request.method == "OPTIONS":

    return jsonify({"ok": True}), 200

  body = request.get_json(silent=True) or {}
  answer = body.get("answer", "")
  retrieved = body.get("retrieved", [])

  if not isinstance(answer, str) or not isinstance(retrieved, list):
    return jsonify(
      {"ok": False, "error": "Fields 'answer' (str) and 'retrieved' (list) are required."}
    ), 400

  verification = verify_nutrition(answer, retrieved)
  return jsonify({"ok": True, "verification": verification}), 200



@app.route("/chat", methods=["POST", "OPTIONS"])
def chat():
  if request.method == "OPTIONS":

    return jsonify({"ok": True}), 200

  if client is None:
    return jsonify({"ok": False, "error": "OPENAI_API_KEY not set on server."}), 500

  body = request.get_json(silent=True) or {}
  user_profile = body.get("user_profile", {})  
  user_query = body.get("query", "")
  k = body.get("k", 6)

  if not isinstance(user_query, str) or not user_query.strip():
    return jsonify({"ok": False, "error": "Missing or empty 'query'"}), 400

  try:
    k = int(k)
  except Exception:
    k = 6

  try:
    retrieved = retrieve(user_query, k=k)
  except Exception as e:
    return jsonify({"ok": False, "error": f"Retrieval failed: {repr(e)}"}), 500

  prompt = build_prompt(user_profile, user_query, retrieved)

  try:
    resp = client.chat.completions.create(
      model=CHAT_MODEL,
      messages=[
        {
          "role": "system",
          "content": (
            "You are a helpful, cautious nutrition assistant. "
            "Be conservative with estimated nutrition values."
          ),
        },
        {"role": "user", "content": prompt},
      ],
      max_tokens=400,
      temperature=0.2,
    )
  except Exception as e:
    return jsonify({"ok": False, "error": repr(e)}), 500

  try:
    assistant_text = resp.choices[0].message.content or ""
  except Exception:
    assistant_text = ""

  verification = verify_nutrition(assistant_text, retrieved)

  return jsonify(
    {
      "ok": True,
      "answer": assistant_text,
      "retrieved": retrieved,
      "verification": verification,
    }
  ), 200


if __name__ == "__main__":
  app.run(host="127.0.0.1", port=7860, debug=True)
