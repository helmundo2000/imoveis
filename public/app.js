(function () {
  'use strict';

  var stageEl = document.getElementById('signage-stage');
  var priceEl = document.getElementById('prop-price');
  var badgeEl = document.getElementById('prop-badge');
  var titleEl = document.getElementById('prop-title');
  var locationEl = document.getElementById('prop-location');
  var specsEl = document.getElementById('prop-specs');
  var specsMinimalEl = document.getElementById('prop-specs-minimal');
  var descEl = document.getElementById('prop-description');
  var photoDotsEl = document.getElementById('photo-dots');
  var qrEl = document.getElementById('prop-qr');
  var emptyEl = document.getElementById('empty-state');
  var transitionOverlayEl = document.getElementById('transition-overlay');
  var transitionVideoEl = document.getElementById('transition-video');
  var customVideoOverlayEl = document.getElementById('custom-video-overlay');
  var customVideoEl = document.getElementById('custom-video');
  var wipeOverlayEl = document.getElementById('wipe-overlay');
  var layerA = document.getElementById('photo-layer-a');
  var layerB = document.getElementById('photo-layer-b');

  var ICONS = {
    area:
      '<svg viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">' +
      '<path d="M32 10 8 30h7v23h12V39h10v14h12V30h7L32 10z"/>' +
      '</svg>',
    bathrooms:
      '<svg viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">' +
      '<path d="M15 29v-9a7 7 0 0 1 14 0v2h-4v-2a3 3 0 0 0-6 0v9h34a3 3 0 0 1 3 3c0 8.2-4.8 14.5-12 16.5V53h-4v-3.7c-1.3.2-2.6.2-4 .2H23c-1.4 0-2.7 0-4-.2V53h-4v-4.5C7.8 46.5 3 40.2 3 32a3 3 0 0 1 3-3h9zm10-9a1 1 0 1 1 0 2 1 1 0 0 1 0-2z"/>' +
      '<circle cx="25" cy="25" r="1.4"/><circle cx="29" cy="26" r="1.4"/><circle cx="27" cy="28.5" r="1.4"/>' +
      '</svg>',
    bedrooms:
      '<svg viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">' +
      '<path d="M10 18a4 4 0 0 1 4-4h36a4 4 0 0 1 4 4v13H10V18zm5 3v6h15v-6H15zm19 0v6h15v-6H34zM6 34h52a3 3 0 0 1 3 3v11h-5v-4H8v4H3V37a3 3 0 0 1 3-3z"/>' +
      '</svg>',
    garage:
      '<svg viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">' +
      '<path d="M18 16h28l6 14h2a3 3 0 0 1 3 3v14h-6v4h-6v-4H19v4h-6v-4H7V33a3 3 0 0 1 3-3h2l6-14zm2.6 4-4 10h30.8l-4-10H20.6zM16 36a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zm32 0a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"/>' +
      '</svg>',
    energy: function (rating) {
      var safeRating = escapeHtml(rating || 'A+');
      var fontSize = safeRating.length > 2 ? 12 : 15;
      return (
        '<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">' +
        '<path d="M32 10 10 27v24a3 3 0 0 0 3 3h38a3 3 0 0 0 3-3V27L32 10z" ' +
        'stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>' +
        '<text x="32" y="42" text-anchor="middle" fill="currentColor" ' +
        'font-family="Montserrat, Arial, sans-serif" font-weight="600" font-size="' +
        fontSize +
        '">' +
        safeRating +
        '</text></svg>'
      );
    },
  };

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function parseQueryParams() {
    var result = {};
    var search = window.location.search || '';
    if (search.charAt(0) === '?') search = search.slice(1);
    if (!search) return result;
    var parts = search.split('&');
    for (var i = 0; i < parts.length; i += 1) {
      var kv = parts[i].split('=');
      if (!kv[0]) continue;
      result[decodeURIComponent(kv[0])] = decodeURIComponent(kv.slice(1).join('=') || '');
    }
    return result;
  }

  var query = parseQueryParams();
  var parsedPropMs = parseInt(query.propertyMs || '', 10);
  var parsedPhotoMs = parseInt(query.photoMs || '', 10);
  var parsedRotate = parseInt(query.rotate || '0', 10);
  var parsedOffset = parseInt(query.offset || query.start || '0', 10);

  var overrides = {
    propertyMs: !isNaN(parsedPropMs) && parsedPropMs >= 3000 ? parsedPropMs : null,
    photoMs: !isNaN(parsedPhotoMs) && parsedPhotoMs >= 1500 ? parsedPhotoMs : null,
    filter: (query.filter || '').replace(/^\s+|\s+$/g, '').toLowerCase(),
    rotate: parsedRotate === 90 || parsedRotate === 180 || parsedRotate === 270 ? parsedRotate : 0,
    offset: !isNaN(parsedOffset) && parsedOffset > 0 ? parsedOffset : 0,
  };

  var state = {
    config: {
      propertyDurationMs: 25000,
      photoDurationMs: 5000,
      photoFadeMs: 1000,
      pollIntervalMs: 60000,
    },
    properties: [],
    videos: [],
    playlist: [],
    pendingPayload: null,
    version: null,
    slotIndex: 0,
    photoIndex: 0,
    activeLayer: 'a',
    paused: false,
    propertyTimer: null,
    photoTimer: null,
    isTransitioning: false,
    isShowingCustomVideo: false,
    cancelCustomVideo: null,
  };

  /* Scales the 1080x1920 virtual stage cleanly on Tizen 4.0 / Chrome 56 / Xopvision zones */
  function updateStageScale() {
    var vw = window.innerWidth || document.documentElement.clientWidth || 1080;
    var vh = window.innerHeight || document.documentElement.clientHeight || 1920;
    var rotated = overrides.rotate === 90 || overrides.rotate === 270;
    var targetW = rotated ? 1920 : 1080;
    var targetH = rotated ? 1080 : 1920;
    var scale = Math.min(vw / targetW, vh / targetH);
    var transformValue =
      'scale(' + scale.toFixed(6) + ')' +
      (overrides.rotate ? ' rotate(' + overrides.rotate + 'deg)' : '');
    stageEl.style.webkitTransform = transformValue;
    stageEl.style.transform = transformValue;
  }

  function requestJson(url) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', url, true);
      xhr.setRequestHeader('Cache-Control', 'no-cache');
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch (err) {
            reject(err);
          }
        } else {
          reject(new Error('HTTP ' + xhr.status));
        }
      };
      xhr.onerror = function () {
        reject(new Error('Network error'));
      };
      xhr.send();
    });
  }

  var videoBlobCache = {};
  var videoBlobInFlight = {};
  var TRANSITION_VIDEO_URL = '/assets/transition.mp4';

  function getCachedVideoUrl(url) {
    if (!url) return Promise.resolve('');
    if (videoBlobCache[url]) {
      return Promise.resolve(videoBlobCache[url]);
    }
    if (!window.URL || typeof window.URL.createObjectURL !== 'function') {
      return Promise.resolve(url);
    }
    if (videoBlobInFlight[url]) {
      return videoBlobInFlight[url];
    }

    var promise = new Promise(function (resolve) {
      try {
        var xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.responseType = 'blob';
        xhr.onload = function () {
          if (xhr.status >= 200 && xhr.status < 300 && xhr.response) {
            try {
              var blobUrl = window.URL.createObjectURL(xhr.response);
              videoBlobCache[url] = blobUrl;
              resolve(blobUrl);
              return;
            } catch (err) {
              /* fallback to direct url */
            }
          }
          resolve(url);
        };
        xhr.onerror = function () {
          resolve(url);
        };
        xhr.send();
      } catch (e) {
        resolve(url);
      }
    }).then(function (resolvedUrl) {
      delete videoBlobInFlight[url];
      return resolvedUrl;
    });

    videoBlobInFlight[url] = promise;
    return promise;
  }

  function pruneVideoBlobCache(activeVideos) {
    if (!window.URL || typeof window.URL.revokeObjectURL !== 'function') return;
    var keep = {};
    keep[TRANSITION_VIDEO_URL] = true;
    var list = activeVideos || [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].url) {
        keep[list[i].url] = true;
      }
    }
    for (var cachedUrl in videoBlobCache) {
      if (Object.prototype.hasOwnProperty.call(videoBlobCache, cachedUrl) && !keep[cachedUrl]) {
        try {
          window.URL.revokeObjectURL(videoBlobCache[cachedUrl]);
        } catch (e) {
          /* ignore */
        }
        delete videoBlobCache[cachedUrl];
      }
    }
  }

  function precacheVideos(videos) {
    var list = videos || [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].url) {
        getCachedVideoUrl(list[i].url);
      }
    }
  }

  function preloadImage(url) {
    if (!url) return Promise.resolve();
    return new Promise(function (resolve) {
      var done = false;
      var finish = function () {
        if (done) return;
        done = true;
        resolve();
      };
      var img = new Image();
      img.onload = finish;
      img.onerror = finish;
      img.src = url;
      setTimeout(finish, 4000);
    });
  }

  function buildSpecsHtml(specs) {
    var items = [];
    if (specs && specs.area) {
      items.push({ icon: ICONS.area, label: specs.area });
    }
    if (specs && specs.bathrooms) {
      items.push({ icon: ICONS.bathrooms, label: String(specs.bathrooms) });
    }
    if (specs && specs.bedrooms) {
      items.push({ icon: ICONS.bedrooms, label: String(specs.bedrooms) });
    }
    if (specs && specs.garage) {
      items.push({ icon: ICONS.garage, label: String(specs.garage) });
    }
    if (specs && specs.energy) {
      items.push({ icon: ICONS.energy(specs.energy), label: 'Classe Energética' });
    }

    if (items.length > 0 && items.length < 4) {
      specsEl.classList.add('is-compact');
    } else {
      specsEl.classList.remove('is-compact');
    }

    var html = '';
    for (var i = 0; i < items.length; i += 1) {
      html +=
        '<div class="spec-item">' +
        '<div class="spec-icon">' + items[i].icon + '</div>' +
        '<div class="spec-value">' + escapeHtml(items[i].label) + '</div>' +
        '</div>';
    }
    return html;
  }

  function buildMinimalSpecsHtml(specs) {
    if (!specs) return '';
    var parts = [];
    if (specs.area) {
      parts.push(specs.area);
    }
    if (specs.bedrooms) {
      parts.push(
        String(specs.bedrooms) + (Number(specs.bedrooms) === 1 ? ' Quarto' : ' Quartos')
      );
    }
    if (specs.bathrooms) {
      parts.push(String(specs.bathrooms) + ' WC');
    }
    if (specs.garage) {
      parts.push(
        String(specs.garage) + (Number(specs.garage) === 1 ? ' Garagem' : ' Garagens')
      );
    }
    if (parts.length === 0) return '';

    var html = '';
    for (var i = 0; i < parts.length; i += 1) {
      if (i > 0) {
        html += '<span class="fs-spec-dot" aria-hidden="true"></span>';
      }
      html += '<span class="fs-spec-chip">' + escapeHtml(parts[i]) + '</span>';
    }
    return html;
  }

  function renderPhotoDots(total, activeIdx) {
    if (!photoDotsEl) return;
    if (!total || total <= 1) {
      photoDotsEl.innerHTML = '';
      return;
    }
    var html = '';
    for (var i = 0; i < total; i += 1) {
      html +=
        '<span class="fs-photo-dot' + (i === activeIdx ? ' is-active' : '') + '"></span>';
    }
    photoDotsEl.innerHTML = html;
  }

  function showPhoto(url, immediate) {
    var incoming = state.activeLayer === 'a' ? layerB : layerA;
    var outgoing = state.activeLayer === 'a' ? layerA : layerB;

    if (immediate) {
      incoming.style.webkitTransition = 'none';
      incoming.style.transition = 'none';
    } else {
      incoming.style.webkitTransition = '';
      incoming.style.transition = '';
    }

    incoming.classList.remove('is-active');
    incoming.classList.remove('is-exiting');
    incoming.src = url || '';

    void incoming.offsetWidth;
    if (immediate) {
      incoming.style.webkitTransition = '';
      incoming.style.transition = '';
    }

    outgoing.classList.remove('is-active');
    outgoing.classList.add('is-exiting');
    incoming.classList.add('is-active');

    state.activeLayer = state.activeLayer === 'a' ? 'b' : 'a';
  }

  function getCurrentProperty() {
    var slot = state.playlist[state.slotIndex];
    return slot && slot.type === 'property' ? slot.property : null;
  }

  function scheduleNextPhoto() {
    clearTimeout(state.photoTimer);
    if (state.paused || state.playlist.length === 0) return;

    var prop = getCurrentProperty();
    if (!prop) return;
    var images = prop.images || [];
    if (images.length <= 1) return;

    var nextIdx = (state.photoIndex + 1) % images.length;
    preloadImage(images[nextIdx]);

    state.photoTimer = setTimeout(function () {
      state.photoIndex = nextIdx;
      preloadImage(images[state.photoIndex]).then(function () {
        showPhoto(images[state.photoIndex], false);
        renderPhotoDots(images.length, state.photoIndex);
        scheduleNextPhoto();
      });
    }, state.config.photoDurationMs);
  }

  function scheduleNextSlot() {
    clearTimeout(state.propertyTimer);
    if (state.paused || state.playlist.length <= 1) return;

    var nextIdx = (state.slotIndex + 1) % state.playlist.length;
    var nextSlot = state.playlist[nextIdx];
    if (nextSlot && nextSlot.type === 'property' && nextSlot.property.images && nextSlot.property.images[0]) {
      preloadImage(nextSlot.property.images[0]);
    }

    state.propertyTimer = setTimeout(function () {
      transitionToSlot(nextIdx, false);
    }, state.config.propertyDurationMs);
  }

  function renderPropertyContent(prop) {
    var priceText = prop.priceFormatted || 'Sob Consulta';
    priceEl.textContent = priceText;
    priceEl.classList.toggle('is-long', priceText.length >= 10 && priceText !== 'Sob Consulta');
    priceEl.classList.toggle('is-consult', priceText === 'Sob Consulta');

    var badgePt = prop.badge && prop.badge.pt ? prop.badge.pt : 'PARA VENDA';
    var badgeEn = prop.badge && prop.badge.en ? prop.badge.en : '';
    var enHtml = badgeEn
      ? '<span class="badge-sep"></span><span>' + escapeHtml(badgeEn) + '</span>'
      : '';
    badgeEl.innerHTML = '<span>' + escapeHtml(badgePt) + '</span>' + enHtml;

    titleEl.textContent = prop.title || '';
    locationEl.textContent = prop.location || '';
    if (specsEl) {
      specsEl.innerHTML = buildSpecsHtml(prop.specs);
    }
    if (specsMinimalEl) {
      specsMinimalEl.innerHTML = buildMinimalSpecsHtml(prop.specs);
    }
    if (descEl) {
      descEl.textContent = prop.description || '';
    }
    if (qrEl) {
      qrEl.innerHTML = prop.qrSvg || '';
    }
    var imgs = prop.images || [];
    renderPhotoDots(imgs.length, 0);
  }

  function waitMs(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function resetWipe() {
    if (!wipeOverlayEl) return;
    wipeOverlayEl.classList.remove('is-covering', 'is-revealing');
    wipeOverlayEl.classList.add('is-resetting');
    void wipeOverlayEl.offsetWidth;
    wipeOverlayEl.classList.remove('is-resetting');
    void wipeOverlayEl.offsetWidth;
  }

  function coverWithWipe() {
    if (!wipeOverlayEl) return Promise.resolve();
    resetWipe();
    wipeOverlayEl.classList.add('is-covering');
    return waitMs(640);
  }

  function revealWithWipe() {
    if (!wipeOverlayEl) return Promise.resolve();
    wipeOverlayEl.classList.remove('is-covering');
    wipeOverlayEl.classList.add('is-revealing');
    return waitMs(620).then(function () {
      resetWipe();
    });
  }

  function waitForTransitionVideoEnd() {
    return new Promise(function (resolve) {
      var settled = false;
      var safetyTimer = null;

      function finish(played) {
        if (settled) return;
        settled = true;
        clearTimeout(safetyTimer);
        transitionVideoEl.removeEventListener('ended', onEnded);
        transitionVideoEl.removeEventListener('error', onError);
        try {
          transitionVideoEl.pause();
        } catch (e) {
          /* ignore */
        }
        resolve(played);
      }

      function onEnded() {
        finish(true);
      }

      function onError() {
        finish(false);
      }

      transitionVideoEl.addEventListener('ended', onEnded);
      transitionVideoEl.addEventListener('error', onError);

      try {
        transitionVideoEl.muted = true;
        transitionVideoEl.currentTime = 0;
      } catch (e) {
        /* ignore */
      }

      var playResult;
      try {
        playResult = transitionVideoEl.play();
      } catch (e) {
        playResult = null;
      }

      if (playResult && typeof playResult.catch === 'function') {
        playResult.catch(function () {
          finish(false);
        });
      }

      var durMs =
        transitionVideoEl.duration && isFinite(transitionVideoEl.duration)
          ? Math.round(transitionVideoEl.duration * 1000) + 800
          : 4200;
      safetyTimer = setTimeout(function () {
        finish(true);
      }, Math.max(3500, durMs));
    });
  }

  function playTransitionVideo(onCovered) {
    var useVideo =
      Boolean(transitionOverlayEl) &&
      Boolean(transitionVideoEl) &&
      query.transitionVideo !== '0';

    // 1. Sweep 4-color blocks from right to left across full screen
    return coverWithWipe().then(function () {
      // 2. While screen is 100% covered, swap underlying property DOM
      return Promise.resolve(onCovered()).then(function () {
        if (!useVideo) {
          return revealWithWipe();
        }

        // 3. Activate video behind the wipe and start playback
        transitionOverlayEl.classList.add('is-active');
        var videoPromise = waitForTransitionVideoEnd();

        // 4. Sweep blocks off to the left to reveal the full-width Habiestilo video
        return revealWithWipe()
          .then(function () {
            return videoPromise;
          })
          .then(function (played) {
            if (!played) {
              transitionOverlayEl.classList.remove('is-active');
              return Promise.resolve();
            }
            // 5. Sweep 4-color blocks back across screen to cover video, then reveal next property
            return coverWithWipe().then(function () {
              transitionOverlayEl.classList.remove('is-active');
              return revealWithWipe();
            });
          });
      });
    });
  }

  function buildPlaylist(properties, videos) {
    var props = properties || [];
    var vids = videos || [];
    var list = [];
    var i;

    if (props.length === 0) {
      for (i = 0; i < vids.length; i += 1) {
        list.push({ type: 'video', video: vids[i] });
      }
      return list;
    }

    var occurrences = [];
    for (i = 0; i < vids.length; i += 1) {
      var v = vids[i];
      var count = parseInt(v.timesPerCycle, 10) || 1;
      if (count < 1) count = 1;
      for (var j = 0; j < count; j += 1) {
        occurrences.push({
          video: v,
          pos: (j + 0.5) / count + i * 0.0001,
        });
      }
    }

    if (occurrences.length === 0) {
      for (i = 0; i < props.length; i += 1) {
        list.push({ type: 'property', property: props[i] });
      }
      return list;
    }

    occurrences.sort(function (a, b) {
      return a.pos - b.pos;
    });

    var buckets = {};
    var totalVids = occurrences.length;
    var totalProps = props.length;
    for (var m = 0; m < totalVids; m += 1) {
      var afterProp = Math.round(((m + 1) * totalProps) / totalVids);
      if (afterProp < 1) afterProp = 1;
      if (afterProp > totalProps) afterProp = totalProps;
      if (!buckets[afterProp]) buckets[afterProp] = [];
      buckets[afterProp].push(occurrences[m].video);
    }

    for (var pIdx = 0; pIdx < totalProps; pIdx += 1) {
      list.push({ type: 'property', property: props[pIdx] });
      var slotVideos = buckets[pIdx + 1];
      if (slotVideos) {
        for (var k = 0; k < slotVideos.length; k += 1) {
          list.push({ type: 'video', video: slotVideos[k] });
        }
      }
    }

    return list;
  }

  function stopCustomVideoElement() {
    if (state.cancelCustomVideo) {
      var cancelFn = state.cancelCustomVideo;
      state.cancelCustomVideo = null;
      cancelFn();
    }
    if (customVideoEl) {
      try {
        customVideoEl.pause();
      } catch (e) {
        /* ignore */
      }
    }
    if (customVideoOverlayEl) {
      customVideoOverlayEl.classList.remove('is-active');
    }
    state.isShowingCustomVideo = false;
  }

  function playCustomVideoUntilEnd(videoItem) {
    return new Promise(function (resolve) {
      if (!customVideoOverlayEl || !customVideoEl || !videoItem || !videoItem.url) {
        resolve('error');
        return;
      }

      var settled = false;
      var safetyTimer = null;

      function cleanup() {
        clearTimeout(safetyTimer);
        customVideoEl.removeEventListener('ended', onEnded);
        customVideoEl.removeEventListener('error', onError);
        customVideoEl.removeEventListener('loadedmetadata', onMetadata);
        if (state.cancelCustomVideo === onCancel) {
          state.cancelCustomVideo = null;
        }
      }

      function finish(outcome) {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          customVideoEl.pause();
        } catch (e) {
          /* ignore */
        }
        resolve(outcome);
      }

      function onEnded() {
        finish('ended');
      }

      function onError() {
        finish('error');
      }

      function onCancel() {
        finish('cancelled');
      }

      function onMetadata() {
        if (customVideoEl.duration && isFinite(customVideoEl.duration)) {
          clearTimeout(safetyTimer);
          var ms = Math.round(customVideoEl.duration * 1000) + 3000;
          safetyTimer = setTimeout(function () {
            finish('ended');
          }, Math.max(4000, ms));
        }
      }

      state.cancelCustomVideo = onCancel;
      customVideoEl.addEventListener('ended', onEnded);
      customVideoEl.addEventListener('error', onError);
      customVideoEl.addEventListener('loadedmetadata', onMetadata);

      getCachedVideoUrl(videoItem.url).then(function (playableUrl) {
        if (settled) return;

        try {
          customVideoEl.muted = true;
          if (customVideoEl.getAttribute('data-loaded-src') !== playableUrl) {
            customVideoEl.src = playableUrl;
            customVideoEl.setAttribute('data-loaded-src', playableUrl);
          }
          customVideoEl.currentTime = 0;
        } catch (e) {
          /* ignore */
        }

        customVideoOverlayEl.classList.add('is-active');
        state.isShowingCustomVideo = true;

        var playResult;
        try {
          playResult = customVideoEl.play();
        } catch (e) {
          playResult = null;
        }

        if (playResult && typeof playResult.catch === 'function') {
          playResult.catch(function () {
            finish('error');
          });
        }
      });

      safetyTimer = setTimeout(function () {
        finish('ended');
      }, 180000);
    });
  }

  function transitionToSlot(targetIndex, immediate) {
    if (state.isTransitioning || state.playlist.length === 0) return Promise.resolve();
    state.isTransitioning = true;
    clearTimeout(state.photoTimer);
    clearTimeout(state.propertyTimer);

    var wasCustomVideo = state.isShowingCustomVideo;
    if (state.cancelCustomVideo) {
      var cancelPrev = state.cancelCustomVideo;
      state.cancelCustomVideo = null;
      cancelPrev();
    }

    if (state.pendingPayload) {
      state.properties = state.pendingPayload.properties;
      state.videos = state.pendingPayload.videos;
      state.playlist = buildPlaylist(state.properties, state.videos);
      state.pendingPayload = null;
      if (state.playlist.length === 0) {
        state.isTransitioning = false;
        return Promise.resolve();
      }
      targetIndex = targetIndex % state.playlist.length;
    }

    state.slotIndex = (targetIndex + state.playlist.length) % state.playlist.length;
    var slot = state.playlist[state.slotIndex];

    if (slot.type === 'video') {
      var startCustomVideo = function () {
        var videoPromise = playCustomVideoUntilEnd(slot.video);
        return Promise.resolve(videoPromise);
      };

      var videoEnterPromise = immediate
        ? Promise.resolve()
        : coverWithWipe();

      return videoEnterPromise.then(function () {
        var playbackPromise = startCustomVideo();
        var revealPromise = immediate ? Promise.resolve() : revealWithWipe();
        return revealPromise.then(function () {
          state.isTransitioning = false;
          return playbackPromise.then(function (outcome) {
            if (outcome === 'cancelled' || state.paused || state.isTransitioning) return;
            if (state.playlist.length === 1) {
              if (outcome === 'ended') transitionToSlot(0, false);
            } else {
              transitionToSlot(state.slotIndex + 1, false);
            }
          });
        });
      });
    }

    state.photoIndex = 0;
    var prop = slot.property;
    var firstImg = prop.images && prop.images[0] ? prop.images[0] : '';

    var prepareNextProperty = function () {
      stopCustomVideoElement();
      return preloadImage(firstImg).then(function () {
        stageEl.classList.remove('is-visible');
        stageEl.classList.remove('is-leaving');
        renderPropertyContent(prop);
        showPhoto(firstImg, true);
      });
    };

    var transitionPromise;
    if (immediate) {
      transitionPromise = prepareNextProperty();
    } else if (wasCustomVideo) {
      // Coming straight from a custom video: smooth 4-color wipe into property (skip redundant bumper video)
      transitionPromise = coverWithWipe().then(function () {
        return prepareNextProperty().then(function () {
          return revealWithWipe();
        });
      });
    } else {
      transitionPromise = playTransitionVideo(prepareNextProperty);
    }

    return transitionPromise.then(function () {
      stageEl.classList.remove('is-leaving');
      void stageEl.offsetWidth;
      stageEl.classList.add('is-visible');

      state.isTransitioning = false;
      scheduleNextPhoto();
      scheduleNextSlot();
    });
  }

  function filterProperties(list) {
    if (!overrides.filter) return list;
    var filtered = [];
    for (var i = 0; i < list.length; i += 1) {
      var p = list[i];
      var bType = (p.businessType || '').toLowerCase();
      var pType = (p.type || '').toLowerCase();
      if (bType.indexOf(overrides.filter) !== -1 || pType.indexOf(overrides.filter) !== -1) {
        filtered.push(p);
      }
    }
    return filtered.length > 0 ? filtered : list;
  }

  function fetchAndApplyProperties() {
    var cacheBust = '?_t=' + Date.now();
    return requestJson('/api/properties' + cacheBust).then(function (data) {
      var list = filterProperties(data.properties || []);
      var videos = Array.isArray(data.videos) ? data.videos : [];
      var nextPlaylist = buildPlaylist(list, videos);

      pruneVideoBlobCache(videos);
      precacheVideos(videos);

      if (nextPlaylist.length === 0) {
        stopCustomVideoElement();
        state.properties = [];
        state.videos = [];
        state.playlist = [];
        state.pendingPayload = null;
        state.version = data.version || data.syncedAt || null;
        clearTimeout(state.photoTimer);
        clearTimeout(state.propertyTimer);
        emptyEl.classList.remove('hidden');
        return;
      }

      emptyEl.classList.add('hidden');
      var nextVersion = data.version || data.syncedAt || null;

      if (state.playlist.length === 0) {
        state.version = nextVersion;
        state.properties = list;
        state.videos = videos;
        state.playlist = nextPlaylist;
        var initialIdx = overrides.offset % state.playlist.length;
        return transitionToSlot(initialIdx, true);
      }

      if (nextVersion && nextVersion !== state.version) {
        state.version = nextVersion;
        state.pendingPayload = {
          properties: list,
          videos: videos,
        };
      }
    });
  }

  function pollForUpdates() {
    if (state.playlist.length === 0 || !state.version) {
      return fetchAndApplyProperties().catch(function (err) {
        if (window.console && console.warn) {
          console.warn('[signage] Falha ao carregar imóveis:', err.message);
        }
      });
    }

    // Lightweight ~70-byte version check so we don't re-download the full properties JSON unless changed
    return requestJson('/api/version?_t=' + Date.now())
      .then(function (vData) {
        var nextVersion = vData && vData.version ? vData.version : null;
        if (nextVersion && nextVersion !== state.version) {
          return fetchAndApplyProperties();
        }
      })
      .catch(function (err) {
        if (window.console && console.warn) {
          console.warn('[signage] Falha ao verificar atualizações:', err.message);
        }
      });
  }

  function setupKioskInteractions() {
    var idleTimer = null;
    var resetIdle = function () {
      document.body.classList.remove('kiosk-idle');
      clearTimeout(idleTimer);
      idleTimer = setTimeout(function () {
        document.body.classList.add('kiosk-idle');
      }, 3000);
    };
    window.addEventListener('mousemove', resetIdle);
    resetIdle();

    window.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight' || e.keyCode === 39) {
        transitionToSlot(state.slotIndex + 1, false);
      } else if (e.key === 'ArrowLeft' || e.keyCode === 37) {
        transitionToSlot(state.slotIndex - 1, false);
      } else if (e.key === ' ' || e.keyCode === 32) {
        e.preventDefault();
        state.paused = !state.paused;
        if (state.isShowingCustomVideo && customVideoEl) {
          try {
            if (state.paused) customVideoEl.pause();
            else customVideoEl.play();
          } catch (err) {
            /* ignore */
          }
          return;
        }
        if (!state.paused) {
          scheduleNextPhoto();
          scheduleNextSlot();
        } else {
          clearTimeout(state.photoTimer);
          clearTimeout(state.propertyTimer);
        }
      }
    });
  }

  function init() {
    updateStageScale();
    window.addEventListener('resize', updateStageScale);
    setupKioskInteractions();

    // Cache transition video once in local Blob memory so Render never re-sends it
    if (transitionVideoEl && query.transitionVideo !== '0') {
      getCachedVideoUrl(TRANSITION_VIDEO_URL).then(function (blobUrl) {
        if (blobUrl && blobUrl !== TRANSITION_VIDEO_URL) {
          transitionVideoEl.src = blobUrl;
        }
      });
    }

    requestJson('/api/config?_t=' + Date.now())
      .then(function (serverCfg) {
        if (serverCfg) {
          if (serverCfg.propertyDurationMs) {
            state.config.propertyDurationMs = serverCfg.propertyDurationMs;
          }
          if (serverCfg.photoDurationMs) {
            state.config.photoDurationMs = serverCfg.photoDurationMs;
          }
          if (serverCfg.photoFadeMs) {
            state.config.photoFadeMs = serverCfg.photoFadeMs;
          }
          if (serverCfg.pollIntervalMs) {
            state.config.pollIntervalMs = serverCfg.pollIntervalMs;
          }
        }
      })
      .catch(function () {
        /* Fallback to default timings */
      })
      .then(function () {
        if (overrides.propertyMs) state.config.propertyDurationMs = overrides.propertyMs;
        if (overrides.photoMs) state.config.photoDurationMs = overrides.photoMs;

        document.documentElement.style.setProperty(
          '--photo-fade-ms',
          state.config.photoFadeMs + 'ms'
        );

        return pollForUpdates();
      })
      .then(function () {
        setInterval(pollForUpdates, state.config.pollIntervalMs);
      });
  }

  init();
})();
