# 工地戰情室（貝克室內裝修 內網版）

公司內部用的工地看板網站：

- **大螢幕** `http://主機IP:port/`：不用密碼、只能看。三頁每 20 秒輪流（工地總覽／工班排程／待選材料），每 60 秒更新資料。**不顯示任何金額、客戶電話、地址。**
- **編輯頁** `http://主機IP:port/edit`：輸入 4 位數共用密碼（預設 0000，第一次登入會提醒改）→ 選修改人 → 修改。

日常操作請看 **[使用說明.md](使用說明.md)**。這份 README 說明「要裝在哪裡跑」。

---

## 跑法一：Mac 雙擊（原本的方式）

雙擊「**啟動.command**」，網址是 `http://這台Mac的IP:8080`。資料在 `data/`，備份在 `backup/`。詳細見使用說明第一、二節。

缺點：那台 Mac 要一直開著、不能睡眠。

## 跑法二：放到 Synology NAS（DS718+，Container Manager）

NAS 本來就 24 小時開著，放上去之後就不用再顧一台 Mac。以下寫給不會寫程式的人，照著點就好。

> 選單名稱以 DSM 7.2 為準，不同版本可能略有差異，但位置都差不多。
> 第一次建立時 NAS 需要能連上網路（會下載一個約 50 MB 的 Python 基礎映像檔）。

### 第 1 步：安裝 Container Manager

1. 用瀏覽器登入 NAS 管理畫面（DSM）。
2. 打開「**套件中心**」→ 搜尋「**Container Manager**」→ 安裝。
   （裝好後 File Station 裡會自動多一個叫「docker」的共用資料夾。）

### 第 2 步：把程式放上 NAS

1. 打開「**File Station**」→ 進到「**docker**」資料夾。
2. 新增資料夾，名字叫 `beck-warroom`。
3. 進到 `beck-warroom`，把這個「工地戰情室」資料夾裡的下列東西**上傳**進去：
   - `server.py`
   - `static`（整個資料夾）
   - `Dockerfile`
   - `docker-compose.yml`
4. 在 `beck-warroom` 裡再新增一個空資料夾，名字叫 `data`。

完成後長這樣：

```
docker/
└── beck-warroom/
    ├── server.py
    ├── static/
    ├── Dockerfile
    ├── docker-compose.yml
    └── data/          ← 資料庫和每日備份會放在這裡
```

> **原本在 Mac 上已經有資料、想搬過來？** 先在 Mac 關掉黑色視窗，把 Mac 上「工地戰情室/data/warroom.db」上傳到 NAS 的 `beck-warroom/data/` 裡，再做第 3 步。沒做的話，NAS 上會是全新的（只有 4 個範例工地）。

### 第 3 步：建立專案（啟動）

1. 打開「**Container Manager**」→ 左邊點「**專案**」→ 按「**新增**」。
2. 填寫：
   - 專案名稱：`beck-warroom`
   - 路徑：按「設定路徑」，選 `docker/beck-warroom`
   - 來源：選「**使用現有的 docker-compose.yml**」
3. 一直按「下一步」（網頁入口 Web Station 那一頁**不用勾**）→ 「**完成**」。
4. 等它跑完（第一次約 1–3 分鐘），看到專案狀態變成綠色「執行中」就好了。

### 第 4 步：打開看看

1. 查 NAS 的 IP：DSM「控制台 → 網路 → 網路介面」，例如 `192.168.1.10`。
2. 在公司任何一台電腦或手機的瀏覽器輸入：
   - 大螢幕：`http://192.168.1.10:8090`
   - 編輯頁：`http://192.168.1.10:8090/edit`
3. **馬上到編輯頁 → 輸入 0000 → 右上角「⚙ 設定」→ 改成新的 4 位數密碼。**

### 第 5 步（建議）：讓網址不會變

- **NAS 用固定 IP**：在公司路由器把 NAS 設成「固定分配 IP（DHCP 保留）」，或在 DSM「控制台 → 網路 → 網路介面 → 編輯」改成手動 IP。不然路由器重開後網址可能會變。
- **大螢幕右上角顯示網址**：用 File Station 打開 `docker-compose.yml`（右鍵 → 用文字編輯器開啟），把 `PUBLIC_URL=` 改成 `PUBLIC_URL=http://192.168.1.10:8090`（換成你 NAS 的 IP），存檔後到 Container Manager → 專案 → `beck-warroom` →「動作」→「**建置**」重新啟動。不改也可以用，只是右上角不顯示網址。
- **NAS 有開防火牆的話**：DSM「控制台 → 安全性 → 防火牆」，允許 TCP 連接埠 **8090**（只允許公司內網即可）。

### 平常要注意什麼

| 事情 | 說明 |
|---|---|
| NAS 重開機 | 會自動啟動，不用管（設定了 `restart: unless-stopped`） |
| 資料在哪 | `docker/beck-warroom/data/warroom.db`，**整個網站的資料都在這一個檔** |
| 備份在哪 | 每天 03:00 自動備份到 `docker/beck-warroom/data/backup/`，保留 30 天 |
| 再多一層保險 | 建議用 NAS 的 **Hyper Backup** 把 `docker/beck-warroom/data` 每天備份到外接硬碟或另一台 NAS |
| 容器刪掉重建 | 資料不會不見（資料在 `data` 資料夾，不在容器裡） |
| 看執行狀況 | Container Manager → 容器 → `beck-warroom` → 「日誌」 |

### 還原某一天的備份（NAS）

1. Container Manager → 專案 → `beck-warroom` →「停止」。
2. File Station 進 `docker/beck-warroom/data/`，把 `warroom.db` 改名成 `warroom-壞掉.db`（先留著）；同一個資料夾如果有 `warroom.db-wal`、`warroom.db-shm` 也一起改名。
3. 從 `data/backup/` 複製想要的那天（例如 `warroom-2026-12-10.db`）到 `data/`，改名成 `warroom.db`。
4. 專案 →「啟動」。

### 程式更新時

1. File Station 把新的 `server.py`、`static` 覆蓋上去（**不要動 `data` 資料夾**）。
2. Container Manager → 專案 → `beck-warroom` →「**停止**」再「**啟動**」（或「動作 → 重新啟動」）。
3. 打開編輯頁，登入畫面最下面的「版本」和設定頁的「程式版本」是新的日期，就代表更新成功。

> 2026-12-15 以前裝的版本：`docker-compose.yml` 也要換新的，並且這一次要用「動作 → **建置**」。之後就只要重新啟動。

---

## 給維護的人

| 項目 | 內容 |
|---|---|
| 技術 | Python 3 內建模組 + SQLite，前端純 HTML/CSS/JS，不用 pip 安裝任何套件、不連外網 |
| 環境變數 | `PORT`（預設 8080，Docker 裡 8090）、`DATA_DIR`（資料庫位置）、`BACKUP_DIR`（備份位置）、`PUBLIC_URL`（大螢幕顯示的網址）、`TZ`（Docker 裡設 Asia/Taipei） |
| 不用密碼的 API | `GET /api/dashboard`（大螢幕用，只回傳案名、工務、工種、日期、燈號，不含金額與客戶資料）、`/api/info`、`/api/auth`、`/api/login`、`/api/logout` |
| 要密碼的 | 其他所有 `/api/*` 和 `/export/*`（沒登入回 401） |
| 密碼 | 存在 `settings` 表，PBKDF2-SHA256 加鹽雜湊；登入狀態存在記憶體（12 小時），程式重開要重新登入 |
| 錯誤鎖定 | 全公司共用一個計數：連錯 5 次鎖 10 分鐘 |

本機試跑 Docker（有裝 Docker 的電腦才需要）：

```bash
docker compose up -d --build
```
