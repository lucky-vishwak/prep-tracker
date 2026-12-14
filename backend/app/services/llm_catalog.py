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


# ---------- what the AI planner needs to call each model ----------
# Per model label: the API model id to try, words that find it in the provider's /models list if that id has
# changed, what the model can do, its context window (thousands of tokens) and its free-tier limits.
# Limits are the published free tiers; `period` is when the daily or monthly count resets.
MODEL_SPECS: dict[tuple[str, str], dict] = {
    ("gemini", "Gemini Flash"): {"id": "gemini-flash-latest", "find": ["flash"], "avoid": ["lite", "image", "tts", "live"], "kind": "chat", "ctx": 1000, "rpm": 10, "daily": 250, "speed": "fast"},
    ("gemini", "Gemini Flash-Lite"): {"id": "gemini-flash-lite-latest", "find": ["flash-lite"], "avoid": ["image", "tts"], "kind": "chat", "ctx": 1000, "rpm": 15, "daily": 1000, "speed": "very fast"},
    ("gemini", "Gemini 4 Hydrogen"): {"id": "gemini-4-hydrogen", "find": ["hydrogen"], "avoid": [], "kind": "chat", "ctx": 1000, "rpm": 5, "daily": 100, "speed": "slower, strongest"},
    ("groq", "gpt-oss-120b"): {"id": "openai/gpt-oss-120b", "find": ["gpt-oss-120b"], "avoid": [], "kind": "chat", "ctx": 128, "rpm": 30, "daily": 1000, "speed": "very fast"},
    ("groq", "gpt-oss-20b"): {"id": "openai/gpt-oss-20b", "find": ["gpt-oss-20b"], "avoid": [], "kind": "chat", "ctx": 128, "rpm": 30, "daily": 1000, "speed": "very fast"},
    ("groq", "Qwen 3.8 27B"): {"id": "qwen/qwen3.8-27b", "find": ["qwen"], "avoid": ["guard"], "kind": "chat", "ctx": 128, "rpm": 30, "daily": 1000, "speed": "very fast"},
    ("openrouter", "Nemotron (:free)"): {"id": "nvidia/nemotron-nano-9b-v2:free", "find": ["nemotron", ":free"], "avoid": [], "kind": "chat", "ctx": 128, "rpm": 20, "daily": 50, "speed": "slow at busy times"},
    ("openrouter", "Gemma 4 (:free)"): {"id": "google/gemma-4-27b-it:free", "find": ["gemma", ":free"], "avoid": [], "kind": "chat", "ctx": 128, "rpm": 20, "daily": 50, "speed": "slow at busy times"},
    ("openrouter", "Other :free model"): {"id": "", "find": [], "avoid": [], "kind": "chat", "ctx": 128, "rpm": 20, "daily": 50, "speed": "slow at busy times"},
    ("nvidia", "DeepSeek (open weights)"): {"id": "", "find": ["deepseek"], "avoid": [], "kind": "chat", "ctx": 128, "rpm": 40, "daily": 0, "speed": "varies"},
    ("nvidia", "Qwen (open weights)"): {"id": "", "find": ["qwen"], "avoid": [], "kind": "chat", "ctx": 128, "rpm": 40, "daily": 0, "speed": "varies"},
    ("nvidia", "Other NIM model"): {"id": "", "find": [], "avoid": [], "kind": "chat", "ctx": 128, "rpm": 40, "daily": 0, "speed": "varies"},
    ("cohere", "Chat"): {"id": "command-a-03-2025", "find": ["command-a"], "avoid": ["vision", "reasoning"], "kind": "chat", "ctx": 256, "rpm": 20, "monthly": 1000, "speed": "fast"},
    ("cohere", "Embeddings"): {"id": "embed-v4.0", "find": ["embed"], "avoid": [], "kind": "embed", "ctx": 128, "rpm": 100, "monthly": 1000, "speed": "fast"},
    ("cohere", "Rerank"): {"id": "rerank-v3.5", "find": ["rerank"], "avoid": [], "kind": "rerank", "ctx": 4, "rpm": 10, "monthly": 1000, "speed": "fast"},
}

# When each provider's free count starts again: "utc" midnight, "pacific" midnight, or the 1st of the month (UTC).
RESET: dict[str, str] = {"gemini": "pacific", "groq": "utc", "openrouter": "utc", "nvidia": "utc", "cohere": "month"}


def spec(provider: str, model: str, extras: dict[str, str] | None = None) -> dict:
    """The model's spec, with the user's own model ID (and the OpenRouter credits limit) applied."""
    extras = extras or {}
    s = dict(MODEL_SPECS.get((provider, model)) or {"id": "", "find": [], "avoid": [], "kind": "chat", "ctx": 128, "rpm": 20, "daily": 0, "speed": ""})
    if extras.get("model_id"):
        s["id"], s["find"] = extras["model_id"], []
    if provider == "openrouter" and extras.get("credits") == "ten":
        s["daily"] = 1000
    if provider == "nvidia" and extras.get("modality") == "vision":
        s["speed"] = "vision model"
    return s


def display_name(provider: str, model: str) -> str:
    """How a model is named in routing and traces, e.g. "Groq · gpt-oss-120b" or "Gemini Flash"."""
    if provider == "gemini":
        return model
    return f"{BY_KEY[provider]['short']} · {model}"
