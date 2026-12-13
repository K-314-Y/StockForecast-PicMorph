// Delegate to the same entry buttons used by the quick home.
function openJourneyEntry(hash) {
  const id = {'#register': 'quickPngRegister', '#growth': 'quickGrow'}[hash];
  if (id) document.getElementById(id).click();
}
const homeGuide = document.getElementById('journey-guide');
const v7HomeNav = document.querySelector('.v7-game-nav');
if (v7HomeNav) {
  const front = document.getElementById('frontCharacter');
  const compactHome = matchMedia('(max-width:680px)');
  function placeGuide() {
    const previous = compactHome.matches ? front : v7HomeNav;
    if (previous.nextElementSibling !== homeGuide) previous.after(homeGuide);
  }
  compactHome.addEventListener('change', placeGuide);
  placeGuide();
}
homeGuide.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (link && link.pathname === location.pathname && link.hash === location.hash)
    openJourneyEntry(link.hash);
});
window.addEventListener('hashchange', () => openJourneyEntry(location.hash));
openJourneyEntry(location.hash);

const activeCard = document.getElementById('avatarDemoChoice');
function updateJourneyIntro() {
  document.getElementById('journey-intro').textContent = activeCard.dataset.current === 'true'
    ? '登録キャラを表示中。次は相棒の育成へ。'
    : '初めてなら PNG・ZIP を登録して表示キャラに切替。';
}
new MutationObserver(updateJourneyIntro).observe(activeCard, {attributes:true, attributeFilter:['data-current']});
updateJourneyIntro();
