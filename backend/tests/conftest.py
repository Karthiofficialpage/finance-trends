import os

# tests must never reach Yahoo: no catch-up sync when the TestClient starts the app
os.environ["APP_AUTO_SYNC"] = "false"
# nor replay the strategy lab presets on the real data, or write its cache
os.environ["APP_LAB_WARM"] = "false"
os.environ["APP_LAB_CACHE"] = "false"
