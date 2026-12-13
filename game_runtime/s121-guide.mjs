// Server-rendered navigation shared by the opt-in home and next-open practice.
export function journeyNav(practice = false, settingsOnly = false) {
  return `<nav id="journey-guide" class="panel" aria-label="遊び方ガイド">
  <strong>遊び方ガイド</strong>
  <p><span id="journey-intro">初めてなら PNG・ZIP を登録して表示キャラに切替。</span>育成・装備・AI設定は任意です。</p>
  <div class="journey-links">
    <a href="/game#register">登録・切替</a>
    <a href="/game#growth">相棒の育成</a>
    <a href="/parts-lab/preview.html" target="_blank" rel="noopener">装備を保存（別タブ）</a>
    <a href="/accessory-analysis.html">装備の分析ルール</a>
    <a href="/next-open-practice#ai-settings">キャラのAI設定</a>
    ${settingsOnly ? '' : `<a href="/next-open-practice#practice-title">翌朝の売買練習</a>
    <a href="/next-open-practice#compare-runs">完走記録を比較</a>`}
  </div>
  <small>育成は冒険後に共有の相棒XPを受け取ります。翌朝の売買練習はXP対象外です。</small>
  ${practice ? '<p id="journey-state" role="status">保存した進行を確認中です。</p>' : ''}
</nav>`;
}

export const journeyStyle = `
.journey-links { display:flex; flex-wrap:wrap; gap:.4rem 1rem; margin:.4rem 0; }
.journey-links a { text-decoration:underline; }
#journey-guide, #character-setting, #comparison p { overflow-wrap:anywhere; }
#comparison { max-width:100%; overflow-x:auto; }
#model-editor, #parameters fieldset { min-width:0; }
#parameters label { display:inline-block; margin:.2rem .5rem .2rem 0; }
#parameters input { width:5.5em; max-width:100%; }
`;
