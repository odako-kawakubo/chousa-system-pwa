export const OPERATION_GUIDE_STEPS = [
  {
    id: 'guide-finish',
    section: '操作ガイド',
    tab: 'finish',
    title: '仕上表',
    text: '部屋名や建材を入力し、必要に応じて行・部屋・階を追加します。コピー、チップ入力、簡易リスト、カラー表示も利用できます。',
    target: () => document.querySelector('#finish .finish-toolbar') || document.getElementById('finish')
  },
  {
    id: 'guide-materials',
    section: '操作ガイド',
    tab: 'materials',
    title: '建材リスト',
    text: '分析の要否、採取数・場所・部位、調査備考、採取チェック、採取日を管理します。統合・削除・再登録は対象を確認してから操作してください。',
    target: () => document.querySelector('#materials .material-list-toolbar') || document.getElementById('materials')
  },
  {
    id: 'guide-photos',
    section: '操作ガイド',
    tab: 'photos',
    title: '写真',
    text: '目視調査と建材採取を切り替え、対象の枠を確認します。採取写真は施工前・施工中・施工後・断面に分けて管理します。',
    target: () => document.querySelector('#photos .photo-mode-sticky') || document.getElementById('photos')
  },
  {
    id: 'guide-output',
    section: '操作ガイド',
    tab: 'sync',
    title: '出力',
    text: '上部の「出力」タブで、建材・部屋別・部位別リストと写真帳をプレビューできます。「出力設定」を確認し、PDF・印刷・Excelから必要な帳票を選択します。',
    target: () => document.querySelector('#sync .output-toolbar') || document.getElementById('sync')
  }
];

// 既存の四つの概要を各項目の先頭に流用する。機能別ガイドは操作を要求しない。
export const OPERATION_GUIDE_TOPICS = [
  { id: 'finish', label: '仕上表', steps: [OPERATION_GUIDE_STEPS[0]] },
  { id: 'materials', label: '建材リスト', steps: [OPERATION_GUIDE_STEPS[1]] },
  {
    id: 'photos', label: '写真の管理', steps: [
      OPERATION_GUIDE_STEPS[2],
      {
        id: 'guide-photo-choices', section: '機能別ガイド', tab: 'photos', title: '撮影と写真選択',
        text: '対象枠の「＋」または「カメラ起動」は、カメラを利用できる環境で使えます。スマートフォンでは背面カメラを優先しますが、PCでもカメラがあれば利用できます。横向きにして撮影・確認します。既存画像は「写真選択」から取り込めます。',
        target: () => document.querySelector('#photos .photo-mode-sticky') || document.getElementById('photos')
      },
      {
        id: 'guide-photo-import', section: '機能別ガイド', tab: 'photos', title: '取り込んだ写真の整理',
        text: '「写真選択」で取り込む画像は、選択中の部屋または建材に登録されます。部位枠や採取枝番・撮影区分は自動で付かないため、対象内の未整理写真を確認してください。SHIRABEとは別の単体カメラアプリで撮影した写真も、SHIRABEへ自動登録はされません。',
        target: () => document.querySelector('#photos .photo-panel') || document.getElementById('photos')
      }
    ]
  },
  {
    id: 'analysis', label: '分析結果', steps: [{
      id: 'guide-analysis', section: '機能別ガイド', tab: 'materials', title: '分析結果',
      text: '建材リストの「分析欄を表示」で結果と備考を確認・編集できます。定性速報PDFは「操作」→「分析結果取込」から読み込み、試料名称を照合して反映します。',
      target: () => document.querySelector('#materials [data-action="toggle-material-analysis-columns"]') || document.getElementById('materials')
    }]
  },
  { id: 'output', label: '帳票の出力', steps: [OPERATION_GUIDE_STEPS[3]] }
];
