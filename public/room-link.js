// Invitations always open the local preview. Never navigate to a pasted origin.
for (const form of document.querySelectorAll('form.quick-join')) {
  const field = form.querySelector('input');
  field.addEventListener('input', () => field.setCustomValidity(''));
  form.addEventListener('submit', event => {
    event.preventDefault();
    const value = field.value.trim();
    const game = form.dataset.game;
    let match;
    if (game && /^[a-f0-9]{32}$/.test(value)) match = [value, game, value];
    else {
      try {
        const url = new URL(value, location.origin);
        if (/^https?:$/.test(url.protocol))
          match = /^\/(play|draw|landlord|mahjong|wolf|spy|bomb|vote)\/([a-f0-9]{32})\/?$/.exec(url.pathname);
      } catch {}
    }
    if (!match || (game && game !== match[1])) {
      field.setCustomValidity(game ? '请粘贴同频猜词的邀请链接或 32 位房间号。' : '请粘贴完整的游戏邀请链接，含游戏名和房间号。');
      field.reportValidity();
      return;
    }
    location.assign('/' + match[1] + '/' + match[2]);
  });
}
