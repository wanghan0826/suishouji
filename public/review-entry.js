// Keep the course shortcuts usable even if the catalogue request fails.
(() => {
  const label = document.querySelector('.finals-count');
  if (!label) return;
  fetch('/api/reviews/courses', {credentials: 'same-origin'})
    .then(response => response.ok ? response.json() : null)
    .then(data => {
      if (!Array.isArray(data?.courses) || !data.courses.length) return;
      const count = data.courses.reduce((sum, course) => sum + course.count, 0);
      if (Number.isSafeInteger(count) && count > 0) {
        label.textContent = data.courses.length + ' 门课 · ' + count + ' 份资料' +
          (data.courses.some(course => course.hasQuiz) ? ' · 在线刷题' : '');
      }
    })
    .catch(() => {});
})();
