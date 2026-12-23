// @ts-check
/*
 * Copyright 2026 Pickup Baseball Foundation
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * @fileoverview Weather Service — Game Detail & Calendar Card UI Renderers.
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 */

(function (/** @type {any} */ root) {
  'use strict';
  var W = root._WeatherInternal = root._WeatherInternal || {};
  function getForecastForGame(iso, loc, cb) { return W.getForecastForGame(iso, loc, cb); }

  function renderDailyRainTrackHtml(dailyList) {
    if (!dailyList || !Array.isArray(dailyList) || dailyList.length === 0) return '';
    var esc = (window.API && window.API.escapeHtml) ? window.API.escapeHtml : function(s) {
      return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };
    var cols = dailyList.map(function(d) {
      var isGame = Boolean(d.isGameDay);
      var isToday = Boolean(d.isToday);
      var hasRain = d.rain > 0;
      var rainClass = hasRain ? 'has-rain' : '';
      var gameClass = isGame ? 'is-game-day' : '';
      var todayClass = isToday ? 'is-today' : '';

      var labels = [];
      if (isToday) labels.push('Today');
      if (isGame) labels.push('Game Day');
      var tagStr = labels.length > 0 ? ' — ' + labels.join(' & ') : '';
      var tempTitle = (d.tempMax != null && d.tempMin != null) ? ' — ' + d.tempMax + '°/' + d.tempMin + '°F' : (d.tempMax != null ? ' — High ' + d.tempMax + '°F' : '');
      var probStr = (d.prob != null && d.prob > 0) ? ' — ' + d.prob + '% rain chance' : '';
      var title = (d.dayName || '') + ' ' + (d.dayMonth || '') + ': ' + d.rainFormatted + tempTitle + ' (' + (d.condition || '') + probStr + ')' + tagStr;

      var pills = [];
      if (isToday) pills.push('<span class="today-pill">Today</span>');
      if (isGame) pills.push('<span class="game-day-pill">Game Day</span>');

      var probHtml = '';
      if (d.prob != null) {
        probHtml = '<span class="day-prob">💧 ' + esc(d.prob) + '%</span>';
      }

      var tempHtml = '';
      if (d.tempMax != null && d.tempMin != null) {
        tempHtml = '<div class="day-temp">' + esc(d.tempMax) + '° / ' + esc(d.tempMin) + '°</div>';
      } else if (d.tempMax != null) {
        tempHtml = '<div class="day-temp">' + esc(d.tempMax) + '°F</div>';
      }

      var condHtml = d.condition ? '<div class="day-condition">' + esc(d.condition) + '</div>' : '';

      var metaItems = [];
      if (probHtml) metaItems.push(probHtml);
      for (var p = 0; p < pills.length; p++) metaItems.push(pills[p]);

      return '<div class="five-day-rain-col ' + gameClass + (todayClass ? ' ' + todayClass : '') + '" title="' + esc(title) + '">' +
        '<div class="day-head">' +
          '<span class="day-title">' + esc(d.dayName || '') + '</span>' +
          (d.dayMonth ? '<span class="day-date">' + esc(d.dayMonth) + '</span>' : '') +
        '</div>' +
        '<div class="day-precip-row">' +
          '<span class="day-emoji">' + esc(d.emoji || '☀️') + '</span>' +
          '<span class="day-rain ' + rainClass + '">' + esc(d.rainFormatted) + '</span>' +
        '</div>' +
        tempHtml +
        condHtml +
        (metaItems.length > 0 ? '<div class="day-tags-row">' + metaItems.join('') + '</div>' : '') +
      '</div>';
    });
    return '<div class="five-day-rain-track">' + cols.join('') + '</div>';
  }

  /**
   * Render unified 5-day 1-hour resolution dual-line SVG plot (Hourly Rainfall line + Surface Water line)
   * aligned directly above the 5 daily columns. Used by both Event Detail and Homepage Calendar Drawer.
   */
  function renderFiveDayLinePlotHtml(forecastResult, opts) {
    if (!forecastResult || !forecastResult.available) return '';
    var r = forecastResult;
    var options = opts || {};
    var escW = (window.API && window.API.escapeHtml) ? window.API.escapeHtml : function(s) {
      return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };
    var dailyList = (r.dailyForecast && Array.isArray(r.dailyForecast)) ? r.dailyForecast : [];
    var fiveDaySeries = (r.hourly5DayBreakdown && r.hourly5DayBreakdown.length > 0)
      ? r.hourly5DayBreakdown
      : (r.hourlyBreakdown || []);
    if (dailyList.length === 0 || fiveDaySeries.length === 0) {
      return renderDailyRainTrackHtml(dailyList);
    }

    var W = 640;
    var H = options.compact ? 68 : 82;
    var padL = 32;
    var padR = 32;
    var padT = 10;
    var padB = 6;
    var plotW = W - padL - padR;
    var plotH = H - padT - padB;
    var baseY = padT + plotH;
    var numDays = dailyList.length;
    var colW = plotW / numDays;

    // Group hourly readings by date & exact hour (0..23) so all 120 hours align 1:1 above the 5 daily columns
    var byDateMap = {};
    var peakRate5d = 0;
    var peakEsm5d = 0;
    for (var si = 0; si < fiveDaySeries.length; si++) {
      var sItem = fiveDaySeries[si];
      var sDate = sItem.time ? sItem.time.split('T')[0] : '';
      var sHr = sItem.time && sItem.time.indexOf('T') !== -1 ? parseInt(sItem.time.split('T')[1].split(':')[0], 10) : 0;
      if (!byDateMap[sDate]) byDateMap[sDate] = {};
      byDateMap[sDate][sHr] = sItem;
      var rNum = Number(sItem.rain) || 0;
      var eNum = Number(sItem.surfaceWater) || 0;
      if (rNum > peakRate5d) peakRate5d = rNum;
      if (eNum > peakEsm5d) peakEsm5d = eNum;
    }
    var rainMaxScale = Math.max(peakRate5d, 0.25);
    var rainMidScale = rainMaxScale / 2;
    var esmMaxScale = Math.max(peakEsm5d, 0.35);
    var esmMidScale = esmMaxScale / 2;

    // True 1-hour resolution (24 hourly points per day = 120 points across 5 days)
    var rainPts = [];
    var curvePts = [];
    var hitMarkers = [];
    var gameBandHtml = '';
    var totalHours = numDays * 24;
    var stepX = plotW / totalHours;

    for (var dIdx = 0; dIdx < numDays; dIdx++) {
      var dayObj = dailyList[dIdx];
      var dayMap = byDateMap[dayObj.date] || {};
      if (dayObj.isGameDay) {
        var gx = padL + dIdx * colW + (12 / 24) * colW;
        var gw = (4 / 24) * colW;
        gameBandHtml = '<rect x="' + gx.toFixed(1) + '" y="0" width="' + gw.toFixed(1) + '" height="' + H + '" class="pbf-rainplot-gameband"/>' +
          '<text x="' + (gx + 1).toFixed(1) + '" y="9" class="pbf-rainplot-gamelbl">GAME</text>';
      }
      for (var hr = 0; hr < 24; hr++) {
        var it = dayMap[hr];
        var globalHr = dIdx * 24 + hr;
        var px = padL + (globalHr + 0.5) * stepX;
        var rainVal = it ? (Number(it.rain) || 0) : 0;
        var esmVal = it && it.surfaceWater != null ? (Number(it.surfaceWater) || 0) : null;

        var ry = baseY - Math.min(plotH, (rainVal / rainMaxScale) * plotH);
        rainPts.push(px.toFixed(1) + ',' + ry.toFixed(1));

        var sy = null;
        if (esmVal != null) {
          sy = baseY - Math.min(plotH, (esmVal / esmMaxScale) * plotH);
          curvePts.push(px.toFixed(1) + ',' + sy.toFixed(1));
        }

        if (rainVal >= 0.01 || (esmVal != null && esmVal >= 0.05 && hr % 3 === 0)) {
          var hLbl = (hr === 0 ? '12a' : (hr < 12 ? (hr + 'a') : (hr === 12 ? '12p' : ((hr - 12) + 'p'))));
          var tip = (dayObj.dayName || '') + ' ' + hLbl + ' · Rain: ' + rainVal.toFixed(2) + '"/hr' +
            (esmVal != null ? (' · Surface water: ' + esmVal.toFixed(2) + '"') : '');
          var dotY = rainVal >= 0.01 ? ry : (sy != null ? sy : baseY);
          var dotCls = rainVal >= 0.35 ? 'pbf-rainplot-dot is-heavy' : (rainVal >= 0.01 ? 'pbf-rainplot-dot' : 'pbf-rainplot-dot is-surface');
          hitMarkers.push('<circle class="' + dotCls + '" cx="' + px.toFixed(1) + '" cy="' + dotY.toFixed(1) + '" r="2.2"><title>' + escW(tip) + '</title></circle>');
        }
      }
    }

    var rainAreaHtml = '';
    if (rainPts.length > 1) {
      var firstX = rainPts[0].split(',')[0];
      var lastX = rainPts[rainPts.length - 1].split(',')[0];
      rainAreaHtml = '<polygon class="pbf-rainplot-rainarea" points="' + firstX + ',' + baseY.toFixed(1) + ' ' + rainPts.join(' ') + ' ' + lastX + ',' + baseY.toFixed(1) + '"/>';
    }

    var gridLines = [
      { frac: 1, rainLbl: rainMaxScale.toFixed(2) + '"', esmLbl: esmMaxScale.toFixed(2) + '"' },
      { frac: 0.5, rainLbl: rainMidScale.toFixed(2) + '"', esmLbl: esmMidScale.toFixed(2) + '"' },
      { frac: 0, rainLbl: '0"', esmLbl: '0"' }
    ].map(function(g) {
      var gy = padT + plotH * (1 - g.frac);
      return '<line x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) + '" class="' + (g.frac === 0 ? 'pbf-rainplot-base' : 'pbf-rainplot-grid') + '"/>' +
        '<text x="2" y="' + (gy + 3).toFixed(1) + '" class="pbf-rainplot-axis is-rain">' + g.rainLbl + '</text>' +
        '<text x="' + (W - 2) + '" y="' + (gy + 3).toFixed(1) + '" text-anchor="end" class="pbf-rainplot-axis is-surface">' + g.esmLbl + '</text>';
    }).join('');

    var vDivs = '';
    for (var vd = 0; vd <= numDays; vd++) {
      var vx = (padL + vd * colW).toFixed(1);
      vDivs += '<line x1="' + vx + '" y1="0" x2="' + vx + '" y2="' + H + '" class="pbf-rainplot-daydiv"/>';
    }

    var alignedCols = dailyList.map(function(d) {
      var colCls = 'pbf-5day-col' + (d.isGameDay ? ' is-game' : '') + (d.rain >= 1.0 ? ' is-heavy' : (d.rain >= 0.15 ? ' is-wet' : ''));
      var tempTxt = d.tempMax != null ? (d.tempMax + '° ' + (d.condition || '')) : (d.condition || '');
      return '<div class="' + colCls + '">' +
        '<div class="pbf-5day-top">' +
          '<span>' + escW(d.dayName || '') + (d.isGameDay ? ' ★' : '') + '</span>' +
          '<span class="pbf-5day-in">' + escW(d.rainFormatted) + '</span>' +
        '</div>' +
        '<div class="pbf-5day-sub">' + escW(tempTxt) + '</div>' +
      '</div>';
    }).join('');

    var legendHtml =
      '<span class="pbf-rainplot-legend">' +
        '<span><span class="pbf-leg-rain"></span>Hourly rain (L: in/hr)</span>' +
        '<span><span class="pbf-leg-line"></span>Surface water (R: in)</span>' +
        '<strong>5d: ' + escW(r.rainfall5DayFormatted) + '</strong>' +
      '</span>';

    var headerHtml = options.hideHeader
      ? '<div class="pbf-tel-subhead pbf-tel-subhead-compact">' + legendHtml + '</div>'
      : '<div class="pbf-tel-subhead">' +
          '<span class="pbf-tel-label">Hourly Rainfall &amp; Surface Water · 5-Day Lookback (1h)</span>' +
          legendHtml +
        '</div>';

    return '<div class="pbf-tel-section' + (options.compact ? ' is-compact' : '') + '">' +
      headerHtml +
      '<div class="pbf-rainplot-card">' +
        '<svg class="pbf-rainplot-svg' + (options.compact ? ' is-compact' : '') + '" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Hourly rainfall line (left axis) and surface water accumulator line (right axis) across the 5-day lookback ending on game day">' +
          gameBandHtml + gridLines + vDivs + rainAreaHtml +
          (rainPts.length > 1 ? '<polyline class="pbf-rainplot-rainline" points="' + rainPts.join(' ') + '"/>' : '') +
          (curvePts.length > 1 ? '<polyline class="pbf-rainplot-curve" points="' + curvePts.join(' ') + '"/>' : '') +
          hitMarkers.join('') +
        '</svg>' +
        '<div class="pbf-5day-aligned" style="grid-template-columns: 5% repeat(' + numDays + ', minmax(0, 1fr)) 5%;">' +
          '<div class="pbf-5day-gutter is-rain" title="Left axis: Hourly rainfall (in/hr)">5d</div>' +
          alignedCols +
          '<div class="pbf-5day-gutter is-surface" title="Right axis: Surface water accumulator (in)">in</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  /**
   * Render an immediate animated loading skeleton so the weather panel never looks blank or broken
   */
  function renderLoadingWidget(containerId) {
    var container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML =
      '<div class="card smart-rainout-card pbf-telemetry-card smart-rainout-skeleton" role="status" aria-live="polite">' +
        '<div class="pbf-weather-loading-head">' +
          '<span class="pbf-weather-spinner" aria-hidden="true"></span>' +
          '<span>Loading live weather &amp; field drainage forecast…</span>' +
        '</div>' +
        '<div class="pbf-tel-grid">' +
          '<div class="pbf-tel-cell"><div class="pbf-skel-bar is-sm"></div><div class="pbf-skel-bar is-lg"></div><div class="pbf-skel-bar is-md"></div></div>' +
          '<div class="pbf-tel-cell"><div class="pbf-skel-bar is-sm"></div><div class="pbf-skel-bar is-lg"></div><div class="pbf-skel-bar is-md"></div></div>' +
          '<div class="pbf-tel-cell"><div class="pbf-skel-bar is-sm"></div><div class="pbf-skel-bar is-lg"></div><div class="pbf-skel-bar is-md"></div></div>' +
        '</div>' +
        '<div class="pbf-skel-plot"></div>' +
      '</div>';
  }

  /**
   * Render the Smart Rainout Assistant Widget HTML
   */
  function renderAssistantWidget(containerId, forecastResult, options) {
    var container = document.getElementById(containerId);
    if (!container) return;

    if (!forecastResult || !forecastResult.available) {
      var isError = forecastResult && forecastResult.error;
      var subText = isError
        ? 'Weather forecast temporarily unavailable. Please check back shortly.'
        : '10-day weather forecasts and 24-hour rainfall drainage tracking activate 10 days before each scheduled game.';
      container.innerHTML = `
        <div class="card" style="border-left: 4px solid var(--border); padding: 16px 20px;">
          <div style="display: flex; align-items: center; gap: 10px;">
            <span style="font-size: 1.5rem;">⛅</span>
            <div>
              <div style="font-weight: 700; color: var(--secondary); font-size: 0.95rem;">
                Smart Rainout Assistant &amp; Weather Prediction
              </div>
              <div style="font-size: 0.82rem; color: var(--text-muted); margin-top: 2px;">
                ${subText}
              </div>
            </div>
          </div>
        </div>
      `;
      return;
    }

    var r = forecastResult;
    var fieldName = options && options.locationName ? options.locationName : (r.locationName || 'Bushrod Park Field');
    var escW = (window.API && window.API.escapeHtml) ? window.API.escapeHtml : function(s) {
      return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };
    var sun = r.sunlight || {
      headline: r.condition || 'Partly Sunny',
      subtext: 'Check local cloud cover',
      level: 'filtered',
      avgBrightness: 55,
      uvMax: null,
      goldenHour: '',
      sunset: '',
      windSpeedMph: null,
      windDir: '',
      feelsLike: r.temperature,
      hours: []
    };

    // Build unified 5-day 1-hour dual-line SVG plot (Hourly Rainfall + Surface Water) directly above the 5 daily columns
    var fiveDayPlotHtml = renderFiveDayLinePlotHtml(r, { compact: false });

    // Build compact Hourly Game Window (12p - 3p) Rain + Sunlight Brightness & Warmth strip
    var sunlightHoursHtml = '';
    if (sun.hours && sun.hours.length > 0) {
      var sunsetPill = sun.sunset
        ? '<div class="pbf-tel-subhead pbf-tel-subhead-compact"><span class="pbf-sunset-pill">' + (sun.goldenHour ? 'Golden ' + escW(sun.goldenHour) + ' · ' : '') + 'Sunset ' + escW(sun.sunset) + '</span></div>'
        : '';
      sunlightHoursHtml =
        '<div class="pbf-tel-section">' +
          sunsetPill +
          '<div class="pbf-sun-hours-grid">' +
            sun.hours.map(function(h) {
              var tempPart = h.temp != null ? (h.temp + '°') : '';
              var rainPart = h.rain >= 0.005 ? h.rainFormatted : 'Dry';
              return '<div class="pbf-sun-hour tone-' + escW(h.tone) + '" title="' + escW(h.label + ': ' + h.skyLabel + ' (' + h.brightness + '% sun brightness, ' + h.cloudPct + '% cloud cover), Rain ' + h.rainFormatted) + '">' +
                '<div class="pbf-sun-hour-top"><strong>' + escW(h.label) + '</strong><span>' + escW(tempPart) + ' · ' + escW(rainPart) + '</span></div>' +
                '<div class="pbf-sun-hour-sky">' + escW(h.skyLabel) + '</div>' +
              '</div>';
            }).join('') +
          '</div>' +
        '</div>';
    }

    // Build inline Game-Day (5 AM - 5 PM) hourly Rain & Surface Water breakdown directly inside the single card
    var timelineHtml = '';
    if (r.hourlyBreakdown && r.hourlyBreakdown.length > 0) {
      var lastItemDate = r.hourlyBreakdown[r.hourlyBreakdown.length - 1].time.split('T')[0];
      var gameDateKey = r.dateKey || (r.targetHourKey ? r.targetHourKey.split('T')[0] : lastItemDate);
      var gameDayHours = r.hourlyBreakdown.filter(function(item) {
        if (!item || !item.time || item.time.indexOf('T') === -1) return false;
        var parts = item.time.split('T');
        if (parts[0] !== gameDateKey) return false;
        var hNum = parseInt(parts[1].split(':')[0], 10);
        return !isNaN(hNum) && hNum >= 5 && hNum <= 17;
      });
      if (gameDayHours.length === 0) {
        gameDayHours = r.hourlyBreakdown.slice(-13);
      }

      var maxDayRain = 0;
      var maxDaySurface = 0;
      for (var gi = 0; gi < gameDayHours.length; gi++) {
        var gr = Number(gameDayHours[gi].rain) || 0;
        var gs = Number(gameDayHours[gi].surfaceWater) || 0;
        if (gr > maxDayRain) maxDayRain = gr;
        if (gs > maxDaySurface) maxDaySurface = gs;
      }
      var rainScaleMax = Math.max(maxDayRain, 0.25);
      var surfaceScaleMax = Math.max(maxDaySurface, 0.25);
      var puddleThreshold = W.HEURISTIC_CONFIG.THRESHOLDS.DAMP_MAX;
      var guideHtml = '';
      if (surfaceScaleMax >= puddleThreshold) {
        var guideTopPx = Math.max(19, Math.min(66, Math.round(19 + (1 - (puddleThreshold / surfaceScaleMax)) * 48)));
        guideHtml = '<div class="hourly-threshold-guide" style="top: ' + guideTopPx + 'px;" title="Puddle Alert threshold: ' + puddleThreshold.toFixed(2) + '&quot; surface water"></div>';
      }
      var firstGameColMarked = false;

      var timelineItems = gameDayHours.map(function(item) {
        var hParts = item.time.split('T')[1].split(':');
        var hourNum = parseInt(hParts[0], 10);
        var hourLabel = (hourNum === 0 || hourNum === 12) ? '12' : (hourNum % 12);
        var ampm = hourNum >= 12 ? 'p' : 'a';
        var shortTime = hourLabel + ampm;
        var rainVal = Number(item.rain) || 0;
        var surfaceVal = Number(item.surfaceWater) || 0;
        var hasRain = rainVal >= 0.005;
        var hasSurface = surfaceVal >= 0.005;
        var rainBarHeight = hasRain ? Math.min(100, Math.max(8, Math.round((rainVal / rainScaleMax) * 100))) : 3;
        var surfaceBarHeight = hasSurface ? Math.min(100, Math.max(8, Math.round((surfaceVal / surfaceScaleMax) * 100))) : 3;
        var isGame = Boolean(item.isGameTime);
        var isWarmupStart = false;
        if (isGame && !firstGameColMarked) {
          isWarmupStart = true;
          firstGameColMarked = true;
        }
        var colClasses = 'drainage-col' + (isGame ? ' is-game-hour' : '') + (isWarmupStart ? ' is-warmup-hour' : '');
        var tooltipText = item.time +
          (isWarmupStart ? ' (Warmups 12 PM)' : (isGame ? ' (Game Window 12-5 PM)' : ' (Morning Drainage)')) +
          ' | Temp: ' + item.temp + '°F' +
          ' | Hourly Rainfall: ' + rainVal.toFixed(2) + ' in/hr' +
          ' | Expected Surface Water: ' + surfaceVal.toFixed(2) + ' in';
        var safeTooltip = escW(tooltipText);

        return `
          <div class="${colClasses}" title="${safeTooltip}">
            <div class="drainage-hour-label">${shortTime}</div>
            <div class="drainage-bars-slot">
              <div class="drainage-bar drainage-bar-rain${hasRain ? '' : ' is-empty'}" style="height: ${rainBarHeight}%;"></div>
              <div class="drainage-bar drainage-bar-surface${hasSurface ? '' : ' is-empty'}" style="height: ${surfaceBarHeight}%;"></div>
            </div>
            <div class="drainage-val-row rain${hasRain ? ' has-value' : ''}">
              ${hasRain ? rainVal.toFixed(2) : '0'}
            </div>
            <div class="drainage-val-row surface${hasSurface ? ' has-value' : ''}">
              ${hasSurface ? surfaceVal.toFixed(2) : '0'}
            </div>
          </div>
        `;
      }).join('');

      timelineHtml = `
        <div class="pbf-tel-section pbf-gameday-hourly">
          <div class="pbf-tel-subhead">
            <span class="pbf-tel-label">Game Day Hourly (5 AM – 5 PM)</span>
          </div>
          <div class="hourly-drainage-scroll">
            <div class="hourly-drainage-grid">
              <div class="hourly-axis-col">
                <div class="hourly-axis-hour">Hour</div>
                <div class="hourly-axis-bars">
                  <div class="hourly-axis-max-pair">
                    <span class="hourly-axis-max rain" title="Hourly rain bar max scale">${rainScaleMax.toFixed(2)}"</span>
                    <span class="hourly-axis-max surface" title="Surface water bar max scale">${surfaceScaleMax.toFixed(2)}"</span>
                  </div>
                  <span>0.00"</span>
                </div>
                <div class="hourly-axis-val rain">💧 Rain</div>
                <div class="hourly-axis-val surface">🌊 Water</div>
              </div>
              <div class="hourly-cols-track">
                ${guideHtml}
                ${timelineItems}
              </div>
            </div>
          </div>
          <p class="pbf-model-note">${escW(r.prognosis)} <strong>${escW(r.recommendation)}</strong> (5-day lookback: &tau; = ${W.HEURISTIC_CONFIG.DRAINAGE_DECAY_HOURS}h surface / ${W.HEURISTIC_CONFIG.DEEP_SOAK_DECAY_HOURS}h deep-soak decay.)</p>
        </div>
      `;
    }

    var windSub = (sun.windSpeedMph != null)
      ? ((sun.windDir ? sun.windDir + ' ' : '') + sun.windSpeedMph + ' mph')
      : fieldName;
    var feelsSub = (sun.feelsLike != null && sun.feelsLike !== r.temperature)
      ? ('Feels ' + sun.feelsLike + '° · ' + windSub)
      : windSub;

    var stampPriority = String(containerId || '').indexOf('admin-weather-panel-') === 0 ? 30 : 20;
    var updatedStampHtml = (typeof W.renderUpdatedStampHtml === 'function' && r.updatedAt)
      ? '<div class="weather-updated-row">' + W.renderUpdatedStampHtml(r.updatedAt, containerId, stampPriority) + '</div>'
      : '';

    container.innerHTML = `
      <div class="card smart-rainout-card pbf-telemetry-card status-${escW(r.status)}">
        <div class="pbf-tel-grid">
          <div class="pbf-tel-cell">
            <div class="pbf-tel-label">Weather &amp; Wind</div>
            <div class="pbf-tel-val">${escW(r.temperature)}°F ${escW(r.condition)}</div>
            <div class="pbf-tel-sub">${escW(feelsSub)}</div>
          </div>
          <div class="pbf-tel-cell">
            <div class="pbf-tel-label">Surface Water (ESM)</div>
            <div class="pbf-tel-val weather-moisture-val">${escW(r.effectiveMoistureFormatted)} · ${escW(r.statusLabel.split('(')[0].trim())}</div>
            <div class="pbf-tel-sub">${escW(r.rainDryingNote)}</div>
          </div>
          <div class="pbf-tel-cell">
            <div class="pbf-tel-label">Sunlight &amp; Warmth</div>
            <div class="pbf-tel-val pbf-sun-val-${escW(sun.level)}">${escW(sun.headline)}</div>
            <div class="pbf-tel-sub">${escW(sun.subtext)}</div>
          </div>
        </div>
        ${fiveDayPlotHtml}
        ${sunlightHoursHtml}
        ${timelineHtml}
        ${updatedStampHtml}
      </div>
    `;
    if (typeof W.syncUpdatedStampVisibility === 'function') {
      W.syncUpdatedStampVisibility();
    }
  }

  /**
   * Automatically populate weather badges across the page
   */
  async function populateCardWeatherBadges() {
    var elements = document.querySelectorAll('[data-weather-date]');
    if (!elements || elements.length === 0) return;

    var groups = {};
    elements.forEach(function(el) {
      var dk = el.getAttribute('data-weather-date');
      var loc = el.getAttribute('data-weather-location') || 'Bushrod Park Field 1';
      if (!dk) return;
      var groupKey = dk + '::' + loc;
      if (!groups[groupKey]) {
        groups[groupKey] = { dateKey: dk, location: loc, elements: [] };
      }
      groups[groupKey].elements.push(el);
    });

    var groupKeys = Object.keys(groups);
    groupKeys.forEach(async function(gk) {
      var grp = groups[gk];
      var iso = grp.dateKey + 'T20:00:00.000Z'; // 12:00 PM Pacific
      var renderGroupBadge = function(forecast) {
        if (!forecast || !forecast.available) return;
        var escBadge = (window.API && window.API.escapeHtml) ? window.API.escapeHtml : function(s) {
          return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        };
        var locPrefix = forecast.locationName ? (escBadge(forecast.locationName) + ' · ') : '';
        var badgeTitle = locPrefix + escBadge(forecast.condition) + ' · Prev 24h Rain: ' + escBadge(forecast.totalRain24hFormatted) + ' (' + escBadge(forecast.statusLabel) + ')';
        grp.elements.forEach(function(el) {
          el.innerHTML =
            '<span class="weather-card-pill ' + escBadge(forecast.badgeClass) + '" title="' + badgeTitle + '">' +
              '<span>' + escBadge(forecast.emoji) + '</span> <span>' + escBadge(forecast.temperature) + '°F</span>' +
            '</span>';
          el.style.display = 'inline-flex';
        });
      };
      try {
        var forecast = await getForecastForGame(iso, grp.location, renderGroupBadge);
        renderGroupBadge(forecast);
      } catch (e) {
        console.warn('[Weather] Failed to update card weather badges:', e);
      }
    });
  }

  // Export to global window object

  W.renderDailyRainTrackHtml = renderDailyRainTrackHtml;
  W.renderFiveDayLinePlotHtml = renderFiveDayLinePlotHtml;
  W.renderLoadingWidget = renderLoadingWidget;
  W.renderAssistantWidget = renderAssistantWidget;
  W.populateCardWeatherBadges = populateCardWeatherBadges;
})(typeof window !== 'undefined' ? window : globalThis);
