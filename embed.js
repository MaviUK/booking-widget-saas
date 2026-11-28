(function () {
  'use strict';
  const script = document.currentScript;
  if (!script || script.dataset.bookingLoaded) return;
  script.dataset.bookingLoaded = 'true';
  const id = script.getAttribute('data-widget-id');
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
    console.warn('BookingKit: add a valid data-widget-id to the embed script.');
    return;
  }
  const origin = new URL(script.src).origin;
  const frame = document.createElement('iframe');
  frame.src = origin + '/api/widget-frame?id=' + encodeURIComponent(id);
  frame.title = 'Online booking form';
  frame.loading = 'lazy';
  frame.style.cssText = 'width:100%;min-height:680px;border:0;display:block;background:transparent;';
  frame.setAttribute('referrerpolicy', 'no-referrer');
  script.insertAdjacentElement('afterend', frame);
  window.addEventListener('message', function (event) {
    if (event.origin !== origin || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (data && data.type === 'bookingkit:height' && typeof data.height === 'number') {
      frame.style.height = Math.max(350, Math.min(1600, Math.ceil(data.height))) + 'px';
    }
  });
}());
