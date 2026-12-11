# 夜更かしビデオ（yofukashi-video）

映像作品選びの解説記事と、深夜のレンタルビデオ店を歩くように作品を探せる **3D店舗（β）** のサイトです。
作品データとパッケージ画像は [FANZA Webサービス](https://affiliate.dmm.com/api/) から取得しています。

**公開ページ:** https://ippo100-bit.github.io/yofukashi-video/

## フォルダ構成

```
index.html          トップページ（年齢確認・PR表記・3D店舗の入口・記事6本・運営者情報・クレジット）
store/              3D店舗（three.js）。トップページの「3D店舗に入る」で全画面に重ねて開く
  index.html
  style.css
  app.js
  config.js         公開してよい設定だけ（API中継サーバーのURLなど）。api_id は書かない
server.py           API中継サーバー（FastAPI）。DMM API へは必ずここを通す
requirements.txt
render.yaml         Render（無料枠）にデプロイするための設定
.env.example        .env のひな形（.env は GitHub に上げない）
```

## ローカルで動かす

```bash
cd yofukashi-video
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # .env を開いて DMM_API_ID= の後ろに API ID を書く
python server.py              # → http://localhost:8000
```

`.env` に `DMM_API_ID` が無いときや API に接続できないときは、3D店舗に架空の「見本ケース」が並びます。

## Render にデプロイする（API中継サーバー）

1. Render で **New → Blueprint** を選び、このリポジトリを指定する（`render.yaml` が読み込まれる）
2. `DMM_API_ID` の入力欄に API ID を入れる（Render の画面にだけ入力する）
3. デプロイが終わったら、表示されたURL（例：`https://yofukashi-video-api.onrender.com`）を
   `store/config.js` の `RENDER_API_ORIGIN` に書いて push する

- Render の無料枠はしばらくアクセスがないと止まり、次のアクセスで起動するまで数十秒かかります。
  その間、3D店舗はまず「見本の棚」を表示し、作品データが届きしだい実際の作品棚に切り替わります。
- Render 上では `SERVE_STATIC=false`（API だけを返す）になっています。ページ本体は GitHub Pages から配信します。
- CORS は `https://ippo100-bit.github.io` からのアクセスを許可しています（`ALLOWED_ORIGINS`）。

## FANZA Webサービスの利用について

- `api_id` は `.env`（Render では Environment）にだけ置き、HTML・JavaScript には含めません。
- APIリクエストのアフィリエイトIDは `3939wars5457-990`（API用の末尾990）です。
- 取得条件は `site=FANZA` / `service=digital` で、店内の「コーナー案内」から並び順とフロアを切り替えられます。
  - 並び替え：人気ランキング（`sort=rank`）/ 最新版・新着（`date`）/ 今月の新作TOP（`rank`＋直近30日の `gte_date`）/ 高評価順（`review`）/ 安い順（`-price`）
  - フロア：すべて（floor なし＝動画全体）/ ビデオ（`videoa`）/ 素人（`videoc`）/ アニメ（`anime`）
  - 許可していない値は安全な既定値（`rank`・期間なし・すべて）に直します。人気ランキングと今月の新作TOPでは、
    棚板（ケースの下）に「人気 No.N」の札を出します（番号は DMM API の人気順での位置。除外した作品の番号は飛びます）。
- 非同意・現実では違法な行為（痴漢・盗撮・拉致監禁など）・極端な暴力・未成年を連想させる語を含む作品は、`server.py` で除外しています
  （`NG_WORDS`。制服・コスプレなど成人同士の一般的なシチュエーションは除外しません。`.env` の `NG_WORDS_EXTRA` で追加可）。
- 除外で1回分（`hits` 件）に足りなくなったときは、続きを DMM API から追加で取得して補充します（1回あたり最大 `UPSTREAM_MAX_REQUESTS` 回、既定4回）。
  サーバーは次に読む位置（`next_offset`）を返し、3D店舗の「次の棚」はそこから続きを読むので、ページ同士で作品が重なりません。
- パッケージ画像は加工しません（切り抜き・フィルタ・文字の重ね描きなし）。
  - 3D空間のケース（棚・手に取ったとき）：`server.py` の `/api/image-proxy` 経由で読み込みます（DMMの画像サーバーがCORSを許可していないため）。
    中継は `https://pics.dmm.co.jp/` と `https://p.dmm.co.jp/` の画像だけを受け付け、ディスクに保存せず、加工もせずにそのまま返します。
    中継が使えない・読めないときは、タイトル・ジャンル入りのレトロなビデオケースで表示します。
  - 横長（幅÷高さ 1.25 以上）の画像はDVDジャケットの展開図として扱い、左 0〜47％をウラ面、47〜53％を背表紙、53〜100％をオモテ面に
    UVマッピングで巻き付けます（3面を合わせて画像全体を表示。上下・開き口側は黒いトールケース）。それ未満の画像は表面だけとしてオモテ面に元の比率のまま貼ります。
  - 棚では、面陳列のケースにオモテ面、背表紙向きのケースに背表紙の部分を、縦横比を保って表示します。
    中継を止めたいときは `.env`（Render では Environment）で `ENABLE_IMAGE_PROXY=false` にします。
  - 手に取ったときのパネル：`<img>` で公式の画像URLをそのまま表示します（中継しない）。枠の比率は画像の縦横比に合わせます。
- サンプル動画：DMM API の `sampleMovieURL` のうち最大サイズの公式プレイヤーURLだけを使います（`https` かつ `dmm.co.jp` / `dmm.com` のURLのみ。それ以外は破棄）。
  動画は中継せず、手に取ったときのパネルで「サンプル動画を見る」を押したときだけ公式プレイヤーを `<iframe>` で表示し、すぐ下に別タブで開くリンクを置きます。
  閉じる・棚に戻す・×・ESC・別のケースを手に取る・店を出る、のどの操作でもプレイヤーを破棄して音声を止めます。
- 表示する作品情報は API の事実データ（タイトル・出演者・監督・メーカー・レーベル・シリーズ・ジャンル・収録時間・発売日・品番）だけです。説明文やレビューは表示しません。
- 購入・視聴ボタンは API の `affiliateURL` を使い、`target="_blank" rel="noopener noreferrer sponsored"` を付けています。
- 3D店舗を開いている間も、画面の上に【PR】表記、下にクレジットを表示しています。

## 画像について

パッケージ画像はこのリポジトリには含まれていません。表示するときに FANZA の画像サーバーから読み込みます。著作権は各権利者に帰属します。

## 以前の3D版

以前の3D版（サブスク連携版）は `backup/3d-original` ブランチに残しています。
