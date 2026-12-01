import os

# tests must never reach Yahoo: no catch-up sync when the TestClient starts the app
os.environ["APP_AUTO_SYNC"] = "false"
