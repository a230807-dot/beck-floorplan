# 貝克室內裝修｜工地戰情室（Docker 版，給 Synology NAS Container Manager 用）
# 只用 Python 內建模組，不用 pip 安裝任何套件
FROM python:3.12-slim

# 時區設成台北，每天 03:00 備份和「今天」的日期才會對
ENV TZ=Asia/Taipei \
    PYTHONUNBUFFERED=1 \
    PORT=8090 \
    DATA_DIR=/data \
    BACKUP_DIR=/data/backup
RUN apt-get update && apt-get install -y --no-install-recommends tzdata \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server.py ./
COPY static ./static

# 資料庫（/data/warroom.db）和備份（/data/backup）都放在掛載的資料夾，容器重開或重建都不會不見
VOLUME ["/data"]
EXPOSE 8090

HEALTHCHECK --interval=60s --timeout=5s --start-period=20s --retries=3 \
  CMD python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8090/api/dashboard', timeout=4)" || exit 1

CMD ["python3", "server.py", "--no-browser"]
