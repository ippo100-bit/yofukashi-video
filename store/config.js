/**
 * 夜更かしビデオ 3D店舗の設定
 * ここに書くのは「公開してよい値」だけ。api_id などの秘密の値は絶対に書かない（server.py の .env にだけ書く）。
 */
(function () {
  // Render にデプロイした server.py のURL（例: "https://yofukashi-video-api.onrender.com"）。デプロイ後にここだけ書き換える
  var RENDER_API_ORIGIN = "";

  var onPages = /\.github\.io$/i.test(location.hostname);
  // ローカル（python server.py → http://localhost:8000）では同じサーバー、GitHub Pages では Render の server.py を使う
  var configured = !onPages || !!RENDER_API_ORIGIN;
  var apiOrigin = onPages ? RENDER_API_ORIGIN.replace(/\/+$/, "") : "";
  window.APP_CONFIG = {
    // true にすると、APIを使わず架空のモックデータで動作確認できる
    USE_MOCK: false,

    API: {
      // 作品データ（未設定の間は「見本の棚」を表示）
      PROXY_ENDPOINT: configured ? apiOrigin + "/api/items" : "",
      // 3D空間のケースに貼る画像の透過中継（CORS対策）。空にすると公式URLを直接読み、読めなければレトロケース
      IMAGE_PROXY_ENDPOINT: configured ? apiOrigin + "/api/image-proxy" : "",

      LABEL: "FANZA",        // 店内の表示名
      SOURCE_NAME: "FANZA",  // 購入・視聴ボタンの表示名

      // 開店時の入荷：HITS 件 × PAGES 回（店内の「次の棚」は HITS × PAGES 件ずつ進む）
      KEYWORDS: [""],
      HITS: 100,
      PAGES: 3,
      OFFSET_START: 1,
      SORT: "rank",          // rank（人気順）/ date（新着順）

      // Render 無料枠はスリープからの起動に数十秒かかるため、待ち時間を長めにして数回やり直す
      TIMEOUT_MS: 75000,
      RETRIES: 3,
    },
  };
})();
