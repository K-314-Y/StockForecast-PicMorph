let pinnedCharacter = null;
let restoredRun = false;

function showJourneyAction() {
  const state = element("journey-state");
  if (!state) return;
  if (!element("error").hidden || !selection) {
    state.textContent = element("error").hidden ? "設定を確認中です。" : "画面のエラーを確認してください。";
    return;
  }
  const action = document.createElement("button");
  action.type = "button";
  let target;
  if (!run) {
    target = "start";
    action.textContent = "練習を開始";
  } else if (completed === total) {
    target = "compare-runs";
    action.textContent = "完走記録を比較";
  } else {
    target = "next";
    action.textContent = (restoredRun ? "続きから再開 · " : "") + (completed + 1) + "日目を開く";
  }
  action.setAttribute("aria-controls", target);
  action.addEventListener("click", () => {
    if (!busy) element(target).click();
  });
  state.replaceChildren("選択中 " + selection.character.name +
    (pinnedCharacter ? " ／ この練習に固定 " + pinnedCharacter.name + " · " + completed + "/" + total + "日" : "") +
    " ／ 次は ", action);
}
