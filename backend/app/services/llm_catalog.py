"""Providers people can add keys for. The frontend builds its form from this list."""

PROVIDERS: list[dict] = [
    {
        "key": "gemini", "label": "Google AI Studio (Gemini)", "short": "Gemini", "color": "#1a5fd1",
        "model_label": "Model", "models": ["Gemini Flash", "Gemini Flash-Lite", "Gemini 4 Hydrogen"],
        "key_label": "API key", "key_placeholder": "AIza…", "key_help": "Create one at aistudio.google.com, then Get API key.",
        "base_url": "https://generativelanguage.googleapis.com", "limit": "5–15 requests/min, counted per project",
        "best": "Strongest free model, long context, images as input",
        "extras": [{"key": "project", "label": "Google Cloud project", "kind": "text", "placeholder": "Optional, e.g. prep-tracker", "help": "Free limits are counted per project."}],
    },
    {
        "key": "groq", "label": "Groq", "short": "Groq", "color": "#b4470a",
        "model_label": "Model", "models": ["gpt-oss-120b", "gpt-oss-20b", "Qwen 3.8 27B"],
        "key_label": "API key", "key_placeholder": "gsk_…", "key_help": "console.groq.com, then API Keys.",
        "base_url": "https://api.groq.com/openai/v1", "limit": "30 requests/min, 1,000/day", "best": "Very fast responses, agents",
        "extras": [],
    },
    {
        "key": "openrouter", "label": "OpenRouter", "short": "OpenRouter", "color": "#5b3fd6",
        "model_label": "Free model", "models": ["Nemotron (:free)", "Gemma 4 (:free)", "Other :free model"],
        "key_label": "API key", "key_placeholder": "sk-or-…", "key_help": "openrouter.ai, then Keys.",
        "base_url": "https://openrouter.ai/api/v1", "limit": "20 requests/min, 50/day", "best": "Trying many models with one key, fallback",
        "extras": [
            {"key": "model_id", "label": "Model ID", "kind": "text", "placeholder": "Any model ID ending in :free", "help": "Copy it from the model page on openrouter.ai.", "required": True, "when": "Other :free model"},
            {"key": "credits", "label": "Credits purchased", "kind": "select", "options": [["none", "No credits: 50 requests/day"], ["ten", "$10 one-time: 1,000 requests/day"]], "help": "A one-time $10 purchase raises the daily limit."},
            {"key": "fallback", "label": "Fallback models", "kind": "text", "placeholder": "Comma-separated :free model IDs, tried in order", "help": "Used when the main model hits its limit."},
        ],
    },
    {
        "key": "nvidia", "label": "NVIDIA NIM", "short": "NVIDIA", "color": "#3f6d0c",
        "model_label": "Model family", "models": ["DeepSeek (open weights)", "Qwen (open weights)", "Other NIM model"],
        "key_label": "API key", "key_placeholder": "nvapi-…", "key_help": "build.nvidia.com, then Get API key.",
        "base_url": "https://integrate.api.nvidia.com/v1", "limit": "Varies by model", "best": "Open models like DeepSeek and Qwen",
        "extras": [
            {"key": "modality", "label": "Type", "kind": "select", "options": [["llm", "Language model"], ["vision", "Vision model"]]},
            {"key": "model_id", "label": "Model ID", "kind": "text", "placeholder": "e.g. publisher/model-name", "help": "Copy it from the model page on build.nvidia.com.", "required": True},
        ],
    },
    {
        "key": "cohere", "label": "Cohere", "short": "Cohere", "color": "#0e6e62",
        "model_label": "Use for", "models": ["Chat", "Embeddings", "Rerank"],
        "key_label": "Trial key", "key_placeholder": "Paste your trial key", "key_help": "dashboard.cohere.com, then API keys.",
        "base_url": "https://api.cohere.com", "limit": "Chat: 20 requests/min, 1,000 calls/month", "best": "Embeddings and rerank for RAG",
        "extras": [],
    },
]

BY_KEY = {p["key"]: p for p in PROVIDERS}


def limit_for(provider: str, extras: dict[str, str]) -> str:
    if provider == "openrouter" and extras.get("credits") == "ten":
        return "20 requests/min, 1,000/day"
    return BY_KEY[provider]["limit"]


def validate(provider: str, model: str, extras: dict[str, str]) -> dict[str, str]:
    """Check the model and extras against the provider's spec; return cleaned extras."""
    spec = BY_KEY.get(provider)
    if spec is None:
        raise ValueError("Unknown provider")
    if model not in spec["models"]:
        raise ValueError(f"{model} is not offered by {spec['short']}")
    clean: dict[str, str] = {}
    for e in spec["extras"]:
        if e.get("when") and e["when"] != model:
            continue
        v = (extras.get(e["key"]) or "").strip()
        if e["kind"] == "select":
            allowed = [o[0] for o in e["options"]]
            v = v if v in allowed else allowed[0]
        if e.get("required") and not v:
            raise ValueError(f"{e['label']} is required")
        if v:
            clean[e["key"]] = v[:300]
    return clean
