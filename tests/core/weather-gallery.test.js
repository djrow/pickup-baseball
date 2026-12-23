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
 * T9.19–T9.27: Weather Engine, Fair-Share Duties, Art Studio, Gallery, ZAP Hardening & BP Order Tests
 */

const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

module.exports = async function registerWeatherGalleryTests(ctx, t9) {
  const { apiReq, db, createSession, CURRENT_APP_VERSION } = ctx;

  const { seedAdminCookie, seedOrgCookie, seedPlayerCookie, sharedEventId, baseUrl, publicDir } = ctx;

  await t9.test('T9.19: Client-Side Weather Engine, Temperature/Emoji Pills & Smart Rainout Assistant Drainage Heuristic', async () => {
    // 1. Verify public/js/weather.js exists and is syntactically valid ES6
    const weatherJsPath = path.join(publicDir, 'js', 'weather.js');
    assert.ok(fs.existsSync(weatherJsPath), 'public/js/weather.js must exist');
    const weatherJsCode = ['weather/drainage.js', 'weather/render.js', 'weather.js'].map((f) => fs.readFileSync(path.join(publicDir, 'js', f), 'utf8')).join('\n');
    assert.ok(!weatherJsCode.includes('?.'), 'weather.js must not contain optional chaining (?.)');
    assert.ok(!weatherJsCode.includes('??'), 'weather.js must not contain nullish coalescing (??)');

    // 2. Execute weather.js in an isolated Node vm context to verify exports & heuristic execution
    const vm = require('vm');
    const mockWidgetContainer = { innerHTML: '' };
    const sandbox = {
      window: {},
      document: {
        getElementById: (id) => (id === 'smart-rainout-widget' ? mockWidgetContainer : null),
        querySelectorAll: () => []
      },
      console: console,
      fetch: globalThis.fetch,
      Intl: Intl,
      Date: Date,
      Math: Math,
      JSON: JSON,
      parseInt: parseInt,
      isNaN: isNaN,
      Array: Array,
      Object: Object,
      String: String,
      Number: Number,
      Set: Set
    };
    vm.createContext(sandbox);
    vm.runInContext(weatherJsCode, sandbox);
    const ws = sandbox.window.WeatherService;
    assert.ok(ws, 'WeatherService must be mounted to window');
    assert.equal(typeof ws.calculateFieldDrainage, 'function');
    assert.equal(typeof ws.renderAssistantWidget, 'function');
    assert.equal(typeof ws.populateCardWeatherBadges, 'function');
    assert.equal(ws.HEURISTIC_CONFIG.DRAINAGE_DECAY_HOURS, 14.0, 'Drainage decay half-life must be 14 hours');

    // 3. Test Drainage Heuristic: Scenario 1 - 0.00" Rain (Dry & Firm)
    const times = [];
    const precipDry = [];
    const precipSatRain = [];
    const precipSunMorningRain = [];
    const temps = [];
    const codes = [];

    for (let i = 0; i < 48; i++) {
      const h = String(i % 24).padStart(2, '0');
      const day = i < 24 ? '2026-11-07' : '2026-11-08';
      times.push(`${day}T${h}:00`);
      precipDry.push(0);
      // Heavy rain on Saturday 12-3 PM (20 hours before Sunday warmups)
      precipSatRain.push(i >= 12 && i <= 15 ? 0.20 : 0);
      // Rain on Sunday morning 9-11 AM (1-3 hours before Sunday warmups)
      precipSunMorningRain.push(i >= 33 && i <= 35 ? 0.20 : 0);
      temps.push(66);
      codes.push(2);
    }

    const rDry = ws.calculateFieldDrainage({
      time: times,
      precipitation: precipDry,
      temperature_2m: temps,
      weathercode: codes
    }, '2026-11-08T12:00');
    assert.equal(rDry.status, 'good', 'Dry weather must result in status good');
    assert.equal(rDry.totalRain24h, 0);
    assert.equal(rDry.effectiveMoisture, 0);
    assert.equal(rDry.rainfall5Day, 0, 'Dry weather must result in 0.00" 5-day rainfall');
    assert.equal(rDry.rainfall5DayFormatted, '0.00"');
    assert.ok(Array.isArray(rDry.dailyForecast), 'calculateFieldDrainage must return dailyForecast array');
    assert.ok(rDry.dailyForecast.length > 0, 'dailyForecast array must contain entries');
    assert.ok(rDry.prognosis.includes('No standing puddles'));
    assert.ok(Array.isArray(rDry.hourlyBreakdown), 'rDry must contain hourlyBreakdown');
    const lastHourlyItem = rDry.hourlyBreakdown[rDry.hourlyBreakdown.length - 1];
    assert.ok(lastHourlyItem.time.endsWith('T18:00'), 'hourlyBreakdown must extend through 6:00 PM (18:00) on event day');
    assert.ok(rDry.hourlyBreakdown.some(h => h.isGameTime), 'hourlyBreakdown must flag game window hours');

    // Test Drainage Heuristic: Scenario 2 - 0.80" Rain Saturday afternoon (Adequate time to drain)
    const rSat = ws.calculateFieldDrainage({
      time: times,
      precipitation: precipSatRain,
      temperature_2m: temps,
      weathercode: codes
    }, '2026-11-08T12:00');
    assert.equal(rSat.status, 'moderate', 'Rain that fell 20h ago and drained must be moderate/playable');
    assert.equal(rSat.totalRain24h, 0.80);
    assert.equal(rSat.rainfall5Day, 0.80, '5-day rainfall must sum precipitation correctly');
    assert.equal(rSat.rainfall5DayFormatted, '0.80"');
    assert.ok(Array.isArray(rSat.dailyForecast), 'rSat must contain dailyForecast array');
    assert.ok(rSat.effectiveMoisture < 0.25 && rSat.effectiveMoisture > 0.10, 'Effective moisture must decay below 0.25" after 20+ hours with 14h decay');
    assert.ok(rSat.recommendation.includes('Playable'));
    assert.ok(rSat.maxSurfaceWater > rSat.maxHourlyRain, 'Cumulative surface water must exceed single-hour rainfall peak during multi-hour rain');
    const rSatNoon = rSat.hourlyBreakdown.find(h => h.time === '2026-11-08T12:00');
    assert.ok(rSatNoon && Math.abs(rSatNoon.surfaceWater - rSat.effectiveMoisture) < 1e-6, 'Noon hourly surfaceWater must match effectiveMoisture when noon is dry');
    const rSatSat4pm = rSat.hourlyBreakdown.find(h => h.time === '2026-11-07T16:00');
    const rSatSat5pm = rSat.hourlyBreakdown.find(h => h.time === '2026-11-07T17:00');
    assert.ok(rSatSat4pm && rSatSat5pm && rSatSat4pm.rain === 0 && rSatSat4pm.surfaceWater > 0.30, 'Surface water must remain above 0.30" immediately after heavy Saturday rain stops');
    assert.ok(rSatSat5pm.surfaceWater < rSatSat4pm.surfaceWater, 'Expected surface water must visibly decay during consecutive dry hours');

    // Test Drainage Heuristic: Scenario 3 - Event day and 4 previous days window (5-day window)
    const sampleDates = [
      '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01',
      '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06',
      '2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11'
    ];
    const samplePrecip = [0, 0, 0.05, 0.10, 0, 0, 0.20, 0.10, 0.25, 0, 0, 0.15, 0.90, 0.80, 0];
    const rEventWindow = ws.calculateFieldDrainage({
      time: times,
      precipitation: precipDry,
      temperature_2m: temps,
      weathercode: codes
    }, '2026-11-08T12:00', {
      time: sampleDates,
      precipitation_sum: samplePrecip
    });
    assert.equal(rEventWindow.dailyForecast.length, 5, 'dailyForecast must have exactly 5 days ending on event day');
    assert.equal(rEventWindow.dailyForecast[4].date, '2026-11-08', 'Last daily breakdown item must be the event day');
    assert.equal(rEventWindow.dailyForecast[4].isGameDay, true, 'Event day must have isGameDay=true');
    assert.equal(rEventWindow.dailyForecast[0].date, '2026-11-04', 'First item must be 4 days prior to event');
    assert.ok(!rEventWindow.dailyForecast.some(d => d.date > '2026-11-08'), 'dailyForecast must not include any days after event');
    assert.ok(!rEventWindow.dailyForecast.some(d => d.date < '2026-11-04'), 'dailyForecast must not include days more than 4 days prior to event');
    assert.equal(rEventWindow.rainfall5Day, 0.50, '5-day rainfall must sum 4 previous days + event day (0.10+0.25+0.15 = 0.50)');
    assert.equal(rEventWindow.rainfall5DayFormatted, '0.50"');

    // Verify Today's rainfall prediction marking in 5-day daily breakdown
    const todayTestList = ws.buildDailyForecast({
      time: sampleDates,
      precipitation_sum: samplePrecip,
      weathercode: sampleDates.map((_, idx) => idx === 8 ? 61 : (idx === 11 ? 0 : 2)),
      temperature_2m_max: sampleDates.map((_, idx) => idx === 11 ? 70 : 65),
      temperature_2m_min: sampleDates.map((_, idx) => idx === 11 ? 53 : 50),
      precipitation_probability_max: sampleDates.map((_, idx) => idx === 8 ? 70 : 10)
    }, null, '2026-11-08', '2026-11-06');
    const todayItem = todayTestList.find(d => d.date === '2026-11-06');
    assert.ok(todayItem, 'Today must be present in 5-day forecast');
    assert.equal(todayItem.isToday, true, 'Today item must have isToday=true');
    const trackHtml = ws.renderDailyRainTrackHtml(todayTestList);
    assert.ok(trackHtml.includes('is-today'), 'renderDailyRainTrackHtml must apply .is-today class');
    assert.ok(trackHtml.includes('today-pill'), 'renderDailyRainTrackHtml must render .today-pill');
    assert.ok(trackHtml.includes('game-day-pill') && trackHtml.includes('Game Day'), 'renderDailyRainTrackHtml must render .game-day-pill');
    assert.ok(trackHtml.includes('class="day-temp"') && trackHtml.includes('70° / 53°'), 'renderDailyRainTrackHtml must render .day-temp high/low temperatures');
    assert.ok(trackHtml.includes('class="day-condition"'), 'renderDailyRainTrackHtml must render .day-condition label');
    assert.ok(trackHtml.includes('class="day-prob"') && trackHtml.includes('70%'), 'renderDailyRainTrackHtml must render .day-prob precipitation probability');

    // Test Drainage Heuristic: Scenario 4 - 0.60" Rain Sunday morning (Recent rain, puddles formed)
    const rSun = ws.calculateFieldDrainage({
      time: times,
      precipitation: precipSunMorningRain,
      temperature_2m: temps,
      weathercode: codes
    }, '2026-11-08T12:00');
    assert.equal(rSun.status, 'rainout_risk', 'Rain 1-3h before warmups must trigger rainout risk due to standing puddles');
    assert.ok(rSun.effectiveMoisture >= 0.40, 'Surface moisture must remain high without drying time');

    // Test Drainage Heuristic: Scenario 5 - Dry noon-2 PM, rain starting at 2 PM (Cut short rather than full rainout)
    const precipLateStart = precipDry.map((_, idx) => (idx === 38 ? 0.15 : (idx === 39 ? 0.23 : 0)));
    const rCutShort = ws.calculateFieldDrainage({
      time: times,
      precipitation: precipLateStart,
      temperature_2m: temps,
      weathercode: codes
    }, '2026-11-08T12:00');
    assert.equal(rCutShort.status, 'alert', 'Rain starting 2+ hours into a dry event must warn as alert instead of full rainout');
    assert.equal(rCutShort.badgeClass, 'badge-orange');
    assert.equal(rCutShort.statusLabel, 'Cut Short by 2 PM Rain');
    assert.ok(rCutShort.prognosis.includes('12 PM – 2 PM') && rCutShort.prognosis.includes('cut short'), 'Prognosis must note dry early window before 2 PM rain');

    // Test Drainage Heuristic: Scenario 6 - Rain starting right at noon (Full rainout)
    const precipEarlyGameRain = precipDry.map((_, idx) => (idx === 36 || idx === 37 ? 0.15 : 0));
    const rEarlyRain = ws.calculateFieldDrainage({
      time: times,
      precipitation: precipEarlyGameRain,
      temperature_2m: temps,
      weathercode: codes
    }, '2026-11-08T12:00');
    assert.equal(rEarlyRain.status, 'rainout_risk', 'Rain starting at 12 PM must trigger rainout_risk');
    assert.equal(rEarlyRain.statusLabel, 'Rainout Expected (Game-Time Rain)');

    // Test Drainage Heuristic: Scenario 7 - Rain only after 4 PM wrap-up (Playable 12-4 PM)
    const precipPostEventRain = precipDry.map((_, idx) => (idx === 41 || idx === 42 ? 0.20 : 0));
    const rPostEvent = ws.calculateFieldDrainage({
      time: times,
      precipitation: precipPostEventRain,
      temperature_2m: temps,
      weathercode: codes
    }, '2026-11-08T12:00');
    assert.equal(rPostEvent.status, 'good', 'Rain starting only at 5-6 PM must not trigger a rainout for the 12-4 PM event');
    assert.ok(rPostEvent.prognosis.includes('after 4:00 PM wrap-up'), 'Prognosis should mention late rain after 4:00 PM');

    // Test Drainage Heuristic: Scenario 8 - 5-Day Lookback (4.00" heavy storm on Wednesday, dry Thu-Sun -> still soggy on Sunday)
    assert.equal(ws.HEURISTIC_CONFIG.LOOKBACK_HOURS, 120, 'Drainage lookback must span 5 days (120 hours)');
    const fiveDayTimes = [];
    const fiveDayPrecip = [];
    const fiveDayTemps = [];
    const fiveDayCodes = [];
    const fiveDayDates = ['2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'];
    for (let dIdx = 0; dIdx < fiveDayDates.length; dIdx++) {
      for (let hr = 0; hr < 24; hr++) {
        fiveDayTimes.push(`${fiveDayDates[dIdx]}T${String(hr).padStart(2, '0')}:00`);
        // 4.00" atmospheric river across 8 hours on Wednesday (dIdx === 0, hours 8..15 -> 0.50"/hr)
        fiveDayPrecip.push(dIdx === 0 && hr >= 8 && hr <= 15 ? 0.50 : 0);
        fiveDayTemps.push(62);
        fiveDayCodes.push(dIdx === 0 && hr >= 8 && hr <= 15 ? 65 : 1);
      }
    }
    const rWedStorm = ws.calculateFieldDrainage({
      time: fiveDayTimes,
      precipitation: fiveDayPrecip,
      temperature_2m: fiveDayTemps,
      weathercode: fiveDayCodes
    }, '2026-11-08T12:00');
    assert.equal(rWedStorm.totalRain24h, 0, 'Sat-Sun 24h rain must be 0.00"');
    assert.equal(rWedStorm.rainfall5Day, 4.00, '5-day rainfall must total 4.00" from Wednesday storm');
    assert.ok(rWedStorm.effectiveMoisture >= 0.22, '5-day deep-soak drainage must keep Sunday ESM >= 0.22" after 4.00" Wednesday storm');
    assert.ok(rWedStorm.status === 'alert' || rWedStorm.status === 'rainout_risk', 'Sunday must still flag wet/soggy field after 4.00" Wednesday storm');
    assert.ok(Array.isArray(rWedStorm.hourly5DayBreakdown) && rWedStorm.hourly5DayBreakdown.length >= 100, 'hourly5DayBreakdown must span the full 5-day lookback');
    const rWedStormNoon = rWedStorm.hourlyBreakdown.find(h => h.time === '2026-11-08T12:00');
    assert.ok(rWedStormNoon && Math.abs(rWedStormNoon.surfaceWater - rWedStorm.effectiveMoisture) < 1e-6, 'Noon surfaceWater must match effectiveMoisture including 5-day deep soak');

    // Scenario 9 - Sunlight Quality & Warmth Forecasting (overcast until 2 PM -> brightens at 2 PM, plus Golden Hour & Sunset)
    const sunCloudLow = fiveDayTimes.map((t) => {
      if (t === '2026-11-08T12:00' || t === '2026-11-08T13:00') return 92;
      if (t === '2026-11-08T14:00' || t === '2026-11-08T15:00') return 10;
      return 30;
    });
    const sunCloudMid = fiveDayTimes.map(() => 10);
    const sunCloudHigh = fiveDayTimes.map(() => 15);
    const sunDirectRad = fiveDayTimes.map((t) => {
      if (t === '2026-11-08T12:00' || t === '2026-11-08T13:00') return 60;
      if (t === '2026-11-08T14:00' || t === '2026-11-08T15:00') return 480;
      return 260;
    });
    const rSunShift = ws.calculateFieldDrainage({
      time: fiveDayTimes,
      precipitation: fiveDayPrecip.map(() => 0),
      temperature_2m: fiveDayTemps,
      apparent_temperature: fiveDayTemps.map((v) => v + 1),
      weathercode: fiveDayCodes.map(() => 1),
      cloud_cover: sunCloudLow,
      cloud_cover_low: sunCloudLow,
      cloud_cover_mid: sunCloudMid,
      cloud_cover_high: sunCloudHigh,
      direct_radiation: sunDirectRad,
      wind_speed_10m: fiveDayTimes.map(() => 9),
      wind_direction_10m: fiveDayTimes.map(() => 270)
    }, '2026-11-08T12:00', {
      time: fiveDayDates,
      sunset: fiveDayDates.map((d) => `${d}T17:02`),
      precipitation_sum: [0, 0, 0, 0, 0]
    });
    assert.ok(rSunShift.sunlight, 'calculateFieldDrainage must attach sunlight forecast');
    assert.equal(rSunShift.sunlight.headline, 'Brightens at 2 PM', 'Must detect overcast-to-bright transition at 2 PM');
    assert.equal(rSunShift.sunlight.sunset, '5:02 PM', 'Must format sunset clock time');
    assert.equal(rSunShift.sunlight.goldenHour, '4:02 PM', 'Must compute golden hour 60m prior to sunset');
    assert.equal(rSunShift.sunlight.windSpeedMph, 9, 'Must compute wind speed in mph');
    assert.equal(rSunShift.sunlight.windDir, 'W', 'Must compute wind compass direction');

    // Verify rendered widget renders a single unified card with 5 AM – 5 PM game-day hourly bars, 5-day plot, and sunlight strip
    ws.renderAssistantWidget('smart-rainout-widget', rSat, { locationName: 'Bushrod Park Field 1' });
    const widgetHtml = mockWidgetContainer.innerHTML;
    assert.ok(!widgetHtml.includes('<details class="pbf-hourly-details"'), 'Widget must render game-day hourly chart inline in a single card without a details popout');
    assert.ok(widgetHtml.includes('Game Day Hourly (5 AM – 5 PM)'), 'Widget must title the game-day 5 AM – 5 PM hourly section');
    assert.ok(!widgetHtml.includes('Peak Rain:'), 'Widget must not repeat redundant Peak Rain chip');
    assert.ok(!widgetHtml.includes('Noon Warmup Water:'), 'Widget must not repeat redundant Noon Warmup Water chip');
    assert.ok(!widgetHtml.includes('Game Window (12p – 4p) · Rain &amp; Sunlight Warmth'), 'Widget must omit redundant game window heading');
    assert.ok(widgetHtml.includes('>5a<') && widgetHtml.includes('>5p<'), 'Hourly section must span 5 AM through 5 PM on game day');
    assert.ok(!widgetHtml.includes('>4a<') && !widgetHtml.includes('>6p<'), 'Hourly section must exclude hours outside 5 AM – 5 PM on game day');
    assert.ok(widgetHtml.includes('drainage-bar-rain') && widgetHtml.includes('drainage-bar-surface'), 'Widget must render separate bars for rainfall and expected surface water');
    assert.ok(widgetHtml.includes('💧 Rain') && widgetHtml.includes('🌊 Water'), 'Widget must label separate numeric rows for Rain and Water');
    assert.ok(widgetHtml.includes('pbf-rainplot-svg'), 'Widget must render unified 5-day hourly rainfall + surface water SVG plot');
    assert.ok(widgetHtml.includes('pbf-rainplot-rainline'), 'Widget must plot 1-hour rainfall as a continuous SVG line');
    assert.ok(widgetHtml.includes('pbf-rainplot-curve'), 'Widget must plot 1-hour surface water as a continuous SVG line');
    assert.ok(!widgetHtml.includes('pbf-rainplot-bar'), '5-day plot must use 1-hour line plot instead of 2-hour bars');
    assert.ok(widgetHtml.includes('pbf-sun-hours-grid'), 'Widget must render 12 PM – 3 PM game window sunlight warmth strip');
    // Verify 5-day plot (using 5-day rWedStorm) contains all 120 hourly points (24h * 5 days) on both rainfall and surface-water lines
    ws.renderAssistantWidget('smart-rainout-widget', rWedStorm, { locationName: 'Bushrod Park Field 1' });
    const fiveDayWidgetHtml = mockWidgetContainer.innerHTML;
    const rainLineMatch = fiveDayWidgetHtml.match(/class="pbf-rainplot-rainline" points="([^"]+)"/);
    const surfLineMatch = fiveDayWidgetHtml.match(/class="pbf-rainplot-curve" points="([^"]+)"/);
    assert.ok(rainLineMatch && rainLineMatch[1].trim().split(/\s+/).length === 120, '5-day hourly rainfall line must plot all 120 individual hours (24h x 5 days)');
    assert.ok(surfLineMatch && surfLineMatch[1].trim().split(/\s+/).length === 120, '5-day surface water line must plot all 120 individual hours (24h x 5 days)');

    // Verify dual independent Y-axes: sustained light rain accumulates high surface water without squashing hourly rain line
    const steadyPrecip = fiveDayTimes.map((t) => (t.startsWith('2026-11-05') || t.startsWith('2026-11-06') ? 0.08 : (t === '2026-11-08T10:00' ? 0.06 : 0)));
    const rSteady = ws.calculateFieldDrainage({
      time: fiveDayTimes,
      precipitation: steadyPrecip,
      temperature_2m: fiveDayTemps,
      weathercode: fiveDayCodes
    }, '2026-11-08T12:00', {
      time: fiveDayDates,
      precipitation_sum: [0, 1.92, 1.92, 0, 0.06]
    });
    ws.renderAssistantWidget('smart-rainout-widget', rSteady, { locationName: 'Bushrod Park Field 1' });
    const dualAxisHtml = mockWidgetContainer.innerHTML;
    assert.ok(dualAxisHtml.includes('pbf-rainplot-axis is-rain') && dualAxisHtml.includes('pbf-rainplot-axis is-surface'), '5-day plot must render separate left (hourly rain) and right (surface water) Y-axis labels');
    assert.ok(dualAxisHtml.includes('Hourly rain (L: in/hr)') && dualAxisHtml.includes('Surface water (R: in)'), '5-day plot legend must label left and right axes');
    const leftTopMatch = dualAxisHtml.match(/class="pbf-rainplot-axis is-rain">([^<]+)</);
    const rightTopMatch = dualAxisHtml.match(/class="pbf-rainplot-axis is-surface">([^<]+)</);
    assert.ok(leftTopMatch && rightTopMatch, '5-day plot must render top scale values for both axes');
    assert.ok(parseFloat(rightTopMatch[1]) > parseFloat(leftTopMatch[1]) * 3, 'Surface water axis max must scale independently above hourly rain axis max');
    assert.ok(dualAxisHtml.includes('hourly-axis-max rain') && dualAxisHtml.includes('hourly-axis-max surface'), 'Game-day hourly bar chart must render separate rain and surface water scale headers');

    // Verify weather "Updated ..." relative timestamp formatting & single-visible-stamp invariant
    assert.equal(typeof ws.formatUpdatedAgo, 'function');
    assert.equal(typeof ws.renderUpdatedStampHtml, 'function');
    assert.equal(typeof ws.syncUpdatedStampVisibility, 'function');
    const nowTs = Date.now();
    assert.equal(ws.formatUpdatedAgo(nowTs - 15000), 'Updated just now');
    assert.equal(ws.formatUpdatedAgo(nowTs - 5 * 60000), 'Updated 5m ago');
    assert.equal(ws.formatUpdatedAgo(nowTs - 3 * 3600000), 'Updated 3h ago');
    assert.equal(ws.formatUpdatedAgo(nowTs - 2 * 86400000), 'Updated 2d ago');
    assert.equal(ws.formatUpdatedAgo(0), '');

    ws.renderAssistantWidget('smart-rainout-widget', Object.assign({}, rSat, { updatedAt: nowTs - 120000 }), { locationName: 'Bushrod Park Field 1' });
    assert.ok(mockWidgetContainer.innerHTML.includes('weather-updated-stamp'), 'renderAssistantWidget must include .weather-updated-stamp when updatedAt is set');
    assert.ok(mockWidgetContainer.innerHTML.includes('Updated 2m ago'), 'renderAssistantWidget must display relative updated time');

    // Verify only one stamp is visible across multiple rendered surfaces and falls back when higher-priority surface is hidden
    const makeMockStamp = (attrs, parent) => {
      const a = Object.assign({}, attrs);
      return {
        hidden: true,
        textContent: '',
        parentNode: parent || null,
        getAttribute: (k) => (a[k] != null ? String(a[k]) : null),
        setAttribute: (k, v) => { a[k] = String(v); },
        removeAttribute: (k) => { delete a[k]; }
      };
    };
    const visiblePanel = { nodeType: 1, hidden: false, style: { display: 'block' }, parentNode: null };
    const hiddenPanel = { nodeType: 1, hidden: false, style: { display: 'none' }, parentNode: null };
    const stampRail = makeMockStamp({ 'data-weather-updated-ts': nowTs - 120000, 'data-weather-priority': 10, 'data-weather-seq': 1 }, visiblePanel);
    const stampDrawer = makeMockStamp({ 'data-weather-updated-ts': nowTs - 120000, 'data-weather-priority': 25, 'data-weather-seq': 2 }, visiblePanel);
    const stampAdminHidden = makeMockStamp({ 'data-weather-updated-ts': nowTs - 60000, 'data-weather-priority': 30, 'data-weather-seq': 3 }, hiddenPanel);
    const mockStamps = [stampRail, stampDrawer, stampAdminHidden];
    const prevQsa = sandbox.document.querySelectorAll;
    sandbox.document.querySelectorAll = (sel) => (sel === '.weather-updated-stamp' ? mockStamps : []);
    try {
      const winner1 = ws.syncUpdatedStampVisibility();
      assert.equal(winner1, stampDrawer, 'Visible calendar drawer (prio 25) must beat rail (prio 10) and hidden admin panel (prio 30)');
      assert.equal(mockStamps.filter(s => !s.hidden).length, 1, 'Exactly one weather updated stamp must be visible');

      hiddenPanel.style.display = 'block';
      const winner2 = ws.syncUpdatedStampVisibility();
      assert.equal(winner2, stampAdminHidden, 'Opening admin panel (prio 30) must claim the single visible stamp');
      assert.equal(mockStamps.filter(s => !s.hidden).length, 1, 'Exactly one stamp must remain visible after opening admin panel');

      hiddenPanel.style.display = 'none';
      const winner3 = ws.syncUpdatedStampVisibility();
      assert.equal(winner3, stampDrawer, 'Closing admin panel must fall back to visible drawer stamp');
      assert.equal(mockStamps.filter(s => !s.hidden).length, 1, 'Exactly one stamp must remain visible after closing admin panel');
    } finally {
      sandbox.document.querySelectorAll = prevQsa;
    }

    // 4. Verify UI Card & Page Integrations
    const appJs = ['app/calendar.js', 'app.js'].map((f) => fs.readFileSync(path.join(publicDir, 'js', f), 'utf8')).join('\n');
    assert.ok(appJs.includes('sunday-weather-badge'), 'app.js must render .sunday-weather-badge container on calendar cards');
    assert.ok(appJs.includes('drawer-weather-'), 'app.js must render drawer weather element');
    assert.ok(appJs.includes('drawer-5day-weather-'), 'app.js must render 5-day rainfall daily strip container in drawer');
    assert.ok(!appJs.includes('5-Day Rainfall Prediction'), 'app.js detail card drawer must omit redundant 5-Day Rainfall Prediction text');
    assert.ok(!appJs.includes('Event day &amp; 4 prior days'), 'app.js detail card drawer must omit redundant subtitle text');
    assert.ok(appJs.includes('populateCardWeatherBadges'), 'app.js must trigger WeatherService.populateCardWeatherBadges()');

    const eventHtml = fs.readFileSync(path.join(publicDir, 'event.html'), 'utf8');
    assert.ok(eventHtml.includes('id="smart-rainout-widget"'), 'event.html must contain #smart-rainout-widget');
    assert.ok(eventHtml.includes('id="event-weather-meta-item"'), 'event.html must contain #event-weather-meta-item');
    assert.ok(eventHtml.includes('/js/weather.js'), 'event.html must script-load weather.js');

    const eventJs = fs.readFileSync(path.join(publicDir, 'js', 'event.js'), 'utf8');
    assert.ok(eventJs.includes('renderAssistantWidget'), 'event.js must call WeatherService.renderAssistantWidget');
    assert.ok(eventJs.includes('10-day forecast activates closer to game'), 'event.js must specify 10-day forecast activation window');

    const headersFile = fs.readFileSync(path.join(publicDir, '_headers'), 'utf8');
    assert.ok(headersFile.includes('https://api.open-meteo.com'), '_headers CSP connect-src must allow https://api.open-meteo.com');
    assert.ok(headersFile.includes('https://geocoding-api.open-meteo.com'), '_headers CSP connect-src must allow https://geocoding-api.open-meteo.com');

    // Test Dynamic Location & Coordinate Extraction
    assert.equal(typeof ws.extractCoordinates, 'function', 'extractCoordinates must be a function');
    assert.equal(typeof ws.resolveCoordsForLocation, 'function', 'resolveCoordsForLocation must be a function');
    const coordDirect = ws.extractCoordinates('Bushrod Diamond 2 (37.8427, -122.2699)');
    assert.ok(coordDirect, 'Direct coordinates should be parsed');

    // Verify SWR cache freshness: <4h stale cache fires onUpdate with live Open-Meteo data, >4h cache waits for live data, and fetch uses cache: 'no-store'
    const swrStore = new Map();
    const fetchCalls = [];
    const makePayload = (tempVal) => ({
      hourly: {
        time: times,
        precipitation: precipDry,
        temperature_2m: times.map(() => tempVal),
        weathercode: codes
      },
      daily: {
        time: ['2026-11-07', '2026-11-08'],
        precipitation_sum: [0, 0],
        weathercode: [2, 2],
        temperature_2m_max: [tempVal, tempVal],
        temperature_2m_min: [tempVal - 10, tempVal - 10]
      }
    });
    let nextTemp = 72;
    const swrSandbox = {
      window: {},
      document: { getElementById: () => null, querySelectorAll: () => [] },
      console: console,
      localStorage: {
        get length() { return swrStore.size; },
        key: (i) => Array.from(swrStore.keys())[i] || null,
        getItem: (k) => (swrStore.has(k) ? swrStore.get(k) : null),
        setItem: (k, v) => { swrStore.set(k, String(v)); }
      },
      fetch: async (url, init) => {
        fetchCalls.push({ url, init });
        return { ok: true, status: 200, json: async () => makePayload(nextTemp) };
      },
      Intl, Date, Math, JSON, parseInt, isNaN, Array, Object, String, Number, Set,
      encodeURIComponent, setTimeout, clearTimeout
    };
    vm.createContext(swrSandbox);
    vm.runInContext(weatherJsCode, swrSandbox);
    const swrWs = swrSandbox.window.WeatherService;
    const bushrodKey = 'pbf_weather_cache_nbm_37.8427_-122.2699';

    // Case A: 1-hour-old cache (>30m, <4h) returns cached 60°F immediately AND pushes fresh 72°F to onUpdate
    swrStore.set(bushrodKey, JSON.stringify({ timestamp: Date.now() - (60 * 60 * 1000), data: makePayload(60) }));
    let updatedFc = null;
    const swrInitial = await swrWs.getForecastForGame('2026-11-08T20:00:00.000Z', 'Bushrod Park', (fresh) => {
      updatedFc = fresh;
    });
    assert.equal(swrInitial.temperature, 60, 'Recent stale (<4h) cache must render immediately');
    await new Promise((r) => setTimeout(r, 25));
    assert.ok(updatedFc && updatedFc.temperature === 72, 'Background SWR refresh must invoke onUpdate with live 72°F forecast');
    assert.equal(fetchCalls[0].init && fetchCalls[0].init.cache, 'no-store', 'Weather fetch must bypass browser HTTP cache with cache: no-store');
    assert.ok(fetchCalls[0].url.includes('models=best_match,ncep_nbm_conus'), 'Weather fetch must request best_match and ncep_nbm_conus models');

    // Unit tests for normalizeForecastPayload (NBM primary + best_match per-index fallback + unsuffixed passthrough)
    const nbmMerged = swrWs.normalizeForecastPayload({
      hourly: {
        time: ['2026-11-08T12:00', '2026-11-08T13:00'],
        precipitation_ncep_nbm_conus: [0.02, 0.0],
        precipitation_best_match: [0.45, 0.0],
        weathercode_ncep_nbm_conus: [2, 1],
        weathercode_best_match: [63, 3],
        temperature_2m_ncep_nbm_conus: [64, 66],
        temperature_2m_best_match: [60, 61],
        wind_speed_10m_ncep_nbm_conus: [7, 8],
        wind_speed_10m_best_match: [12, 14],
        direct_radiation_ncep_nbm_conus: [520, null],
        direct_radiation_best_match: [410, 480],
        cloud_cover_low_best_match: [15, 20],
        cloud_cover_mid_best_match: [10, 5],
        cloud_cover_high_best_match: [5, 0]
      },
      daily: {
        time: ['2026-11-08'],
        precipitation_sum_ncep_nbm_conus: [0.05],
        precipitation_sum_best_match: [0.55],
        uv_index_max_best_match: [5]
      }
    });
    assert.deepEqual(nbmMerged.hourly.precipitation, [0.02, 0.0], 'NBM hourly precipitation must win over best_match');
    assert.deepEqual(nbmMerged.hourly.weathercode, [2, 1], 'NBM weathercode must win over best_match');
    assert.deepEqual(nbmMerged.hourly.temperature_2m, [64, 66], 'NBM temperature must win over best_match');
    assert.deepEqual(nbmMerged.hourly.wind_speed_10m, [7, 8], 'NBM wind speed must win over best_match');
    assert.deepEqual(nbmMerged.hourly.direct_radiation, [520, 480], 'Null NBM direct_radiation hour must fall back to best_match');
    assert.deepEqual(nbmMerged.hourly.cloud_cover_low, [15, 20], 'Missing NBM cloud_cover_low must fall back to best_match');
    assert.deepEqual(nbmMerged.hourly.cloud_cover_mid, [10, 5], 'Missing NBM cloud_cover_mid must fall back to best_match');
    assert.deepEqual(nbmMerged.hourly.cloud_cover_high, [5, 0], 'Missing NBM cloud_cover_high must fall back to best_match');
    assert.deepEqual(nbmMerged.daily.precipitation_sum, [0.05], 'NBM daily precipitation_sum must win over best_match');
    assert.deepEqual(nbmMerged.daily.uv_index_max, [5], 'Missing NBM uv_index_max must fall back to best_match');

    const nonConusMerged = swrWs.normalizeForecastPayload({
      hourly: {
        time: ['2026-11-08T12:00'],
        precipitation_ncep_nbm_conus: [null],
        precipitation_best_match: [0.12]
      }
    });
    assert.deepEqual(nonConusMerged.hourly.precipitation, [0.12], 'Non-CONUS all-null NBM array must fall back to best_match');

    const unsuffixedInput = { hourly: { time: ['2026-11-08T12:00'], precipitation: [0.01] }, daily: { time: ['2026-11-08'], precipitation_sum: [0.01] } };
    assert.equal(swrWs.normalizeForecastPayload(unsuffixedInput), unsuffixedInput, 'Unsuffixed single-model payload must pass through unchanged');

    // Case B: 6-hour-old cache (>4h) must NOT return yesterday/stale 55°F — must await fresh 75°F live response
    const swrStoreOld = new Map([[bushrodKey, JSON.stringify({ timestamp: Date.now() - (6 * 60 * 60 * 1000), data: makePayload(55) })]]);
    nextTemp = 75;
    const oldSandbox = Object.assign({}, swrSandbox, {
      window: {},
      localStorage: {
        get length() { return swrStoreOld.size; },
        key: (i) => Array.from(swrStoreOld.keys())[i] || null,
        getItem: (k) => (swrStoreOld.has(k) ? swrStoreOld.get(k) : null),
        setItem: (k, v) => { swrStoreOld.set(k, String(v)); }
      }
    });
    vm.createContext(oldSandbox);
    vm.runInContext(weatherJsCode, oldSandbox);
    const liveFc = await oldSandbox.window.WeatherService.getForecastForGame('2026-11-08T20:00:00.000Z', 'Bushrod Park');
    assert.equal(liveFc.temperature, 75, 'Cache older than 4h must await live forecast instead of rendering stale data');
    assert.equal(Math.round(coordDirect.latitude * 1000) / 1000, 37.843);
    assert.equal(Math.round(coordDirect.longitude * 1000) / 1000, -122.270);

    const coordMapUrl = ws.getCoordsForLocation('https://maps.google.com/?q=37.7749,-122.4194');
    assert.equal(Math.round(coordMapUrl.latitude * 1000) / 1000, 37.775);

    const bushrodCoords = ws.getCoordsForLocation('Bushrod Park Field 1');
    assert.equal(Math.round(bushrodCoords.latitude * 1000) / 1000, 37.843);

    const sanPabloCoords = ws.getCoordsForLocation('San Pablo Park Field 2, Berkeley');
    assert.equal(Math.round(sanPabloCoords.latitude * 1000) / 1000, 37.856);

    const bigRecCoords = ws.getCoordsForLocation('Big Rec Field, San Francisco');
    assert.equal(Math.round(bigRecCoords.latitude * 1000) / 1000, 37.769);

    const washingtonCoords = ws.getCoordsForLocation('Washington Park, Alameda');
    assert.equal(Math.round(washingtonCoords.latitude * 1000) / 1000, 37.772);

    const unknownCoords = ws.getCoordsForLocation('Unknown Unscheduled Field 999');
    assert.equal(Math.round(unknownCoords.latitude * 1000) / 1000, 37.843, 'Unknown location safely defaults to Bushrod');

    assert.ok(appJs.includes('data-weather-location'), 'app.js must pass data-weather-location to calendar card badge');

    assert.ok(weatherJsCode.includes('forecast_days=10'), 'weather.js must query 10-day forecast horizon');
    assert.ok(weatherJsCode.includes('renderDailyRainTrackHtml'), 'weather.js must define renderDailyRainTrackHtml');
    assert.ok(weatherJsCode.includes('five-day-rain-track'), 'weather.js must render .five-day-rain-track');
    assert.ok(weatherJsCode.includes('10-day weather forecasts'), 'weather.js must describe 10-day forecast in assistant widget');
    assert.ok(weatherJsCode.includes('10-day weather forecasts'), 'weather.js must describe 10-day forecast in assistant widget');

    const adminHtml = fs.readFileSync(path.join(publicDir, 'admin.html'), 'utf8');
    assert.ok(adminHtml.includes('/js/weather.js'), 'admin.html must script-load weather.js');

    const adminJs = ['admin/backup.js', 'admin/events-create.js', 'admin/events-tasks.js', 'admin/users-moderation.js', 'admin/content-media.js', 'admin.js']
      .map((f) => fs.readFileSync(path.join(publicDir, 'js', f), 'utf8'))
      .join('\n');
    assert.ok(adminJs.includes('toggleAdminWeatherPanel'), 'admin.js must define toggleAdminWeatherPanel');

    const indexHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
    assert.ok(indexHtml.includes('/js/weather.js'), 'index.html must script-load weather.js');
    assert.ok(!indexHtml.includes('sunday-rules-accordion'), 'index.html must have rules accordion removed');
    assert.ok(indexHtml.includes('sunday-routine-section'), 'index.html must contain sunday-routine-section');
    assert.ok(indexHtml.includes('Sunday Afternoon Routine (12:00 PM – 4:00 PM)'), 'index.html must display Sunday Afternoon Routine');
    assert.ok(!weatherJsCode.includes('Sunday Afternoon Routine'), 'weather.js must not contain Sunday Afternoon Routine');

    const swJs = fs.readFileSync(path.join(publicDir, 'sw.js'), 'utf8');
    assert.ok(swJs.includes('/js/weather.js'), 'sw.js must cache /js/weather.js for offline use');

    // 5. Verify Handbook documentation
    const handbookMd = fs.readFileSync(path.join(ctx.rootDir, 'HANDBOOK.md'), 'utf8');
    assert.ok(handbookMd.includes('Sunday Afternoon Routine (12:00 PM – 4:00 PM)'), 'HANDBOOK.md must document authentic 12 PM - 4 PM routine');
    assert.ok(handbookMd.includes('Smart Rainout Assistant & 24-Hour Surface Accumulation Drainage Tracker'), 'HANDBOOK.md must document Smart Rainout Assistant');
    assert.ok(handbookMd.includes('Dynamic Field Location Awareness'), 'HANDBOOK.md must document Dynamic Field Location Awareness');
    assert.ok(handbookMd.includes('10-day weather forecast'), 'HANDBOOK.md must document 10-day weather forecast');
    assert.ok(handbookMd.includes('12:00 PM – 12:30 PM (Warm-ups & Throwing)'), 'HANDBOOK.md must document warmups and throwing');
    assert.ok(handbookMd.includes('12:30 PM – 1:30 PM (Batting Practice)'), 'HANDBOOK.md must document 1 hour of BP');
    assert.ok(handbookMd.includes('3:15 PM – 4:00 PM (Fielding Drills & Field Care)'), 'HANDBOOK.md must document drills and dragging until 4pm');
  });

  await t9.test('T9.20: Paid Operations & Fair-Share Task Scheduling Policy (12-Week Unlock, Badges, Rolling Cap, and Hero Credits)', async () => {
    // 1. Create a future event >12 weeks away (e.g. 16 weeks ahead)
    const farDate = new Date(Date.now() + 16 * 7 * 24 * 3600 * 1000).toISOString();
    const farRes = await apiReq('POST', '/api/events', seedOrgCookie, {
      title: 'Far Future Game (Locked Tasks)',
      location: 'Bushrod Park Field 1',
      event_date: farDate
    });
    assert.equal(farRes.status, 200);
    const farId = farRes.data.eventId;

    // Check GET details
    const farDetail = await apiReq('GET', `/api/events/${farId}`, null);
    assert.equal(farDetail.status, 200);
    assert.equal(farDetail.data.event.is_tasks_unlocked, false, 'Far future event tasks must be locked');
    assert.equal(farDetail.data.event.task_tier, 'locked', 'Task tier must be locked');

    // Attempting to select task when locked must return 400
    const farDutyId = farDetail.data.duties[0].id;
    const lockAttempt = await apiReq('POST', `/api/events/${farId}/rsvp`, null, {
      name: 'Early Bird',
      email: 'early_bird@sundaypickup.org',
      players_count: 1,
      duty_ids: [farDutyId]
    });
    assert.equal(lockAttempt.status, 400);
    assert.ok(lockAttempt.data.error.includes('locked until'), 'Error must specify tasks are locked');

    // 2. Create an event in Tier 1 (e.g. 8 weeks away)
    const tier1Date = new Date(Date.now() + 8 * 7 * 24 * 3600 * 1000).toISOString();
    const t1Res = await apiReq('POST', '/api/events', seedOrgCookie, {
      title: 'Tier 1 Scheduling Game',
      location: 'Bushrod Park Field 1',
      event_date: tier1Date
    });
    assert.equal(t1Res.status, 200);
    const t1Id = t1Res.data.eventId;

    const t1Detail = await apiReq('GET', `/api/events/${t1Id}`, null);
    assert.equal(t1Detail.data.event.is_tasks_unlocked, true, 'Tier 1 event tasks must be unlocked');
    assert.equal(t1Detail.data.event.task_tier, 'tier1', 'Task tier must be tier1');

    const machineDuty = t1Detail.data.duties.find(d => d.title.toLowerCase().includes('machine'));
    const fieldDuty = t1Detail.data.duties.find(d => d.title.toLowerCase().includes('drag'));
    assert.ok(machineDuty, 'Must have pitching machine duty');
    assert.ok(fieldDuty, 'Must have field dragging duty');
    assert.equal(machineDuty.is_eligible, false, 'Logged-out visitor must not be eligible for certified task');
    assert.equal(machineDuty.ineligibility_reason, 'To select this task you must first complete training');
    assert.equal(fieldDuty.ineligibility_reason, 'To select this task you must first complete training');

    // Unauthenticated or unbadged player claiming machine duty -> 400
    const unbadgedAttempt = await apiReq('POST', `/api/events/${t1Id}/rsvp`, null, {
      name: 'Uncertified Worker',
      email: 'uncertified@sundaypickup.org',
      players_count: 1,
      duty_ids: [machineDuty.id]
    });
    assert.equal(unbadgedAttempt.status, 400);
    assert.ok(unbadgedAttempt.data.error.includes('complete training'));
    assert.ok(unbadgedAttempt.data.error.includes('Pitching Machine Badge'));

    // Register a certified worker
    const workerUser = db.prepare("INSERT INTO users (name, email, role, machine_badge, field_badge, hero_credits) VALUES (?, ?, 'player', 1, 1, 0)").run(
      'Certified Pro', 'certified_pro@sundaypickup.org'
    );
    const workerId = workerUser.lastInsertRowid;
    const workerSession = createSession(workerId).sessionId;
    const workerCookie = `baseball_session=${workerSession}`;

    // Badged player claiming machine duty -> 200
    const badgedRsvp = await apiReq('POST', `/api/events/${t1Id}/rsvp`, workerCookie, {
      players_count: 1,
      duty_ids: [machineDuty.id]
    });
    assert.equal(badgedRsvp.status, 200, 'Certified badged worker must be permitted to claim machine duty');

    // 3. Test Admin badge and hero credits update endpoint
    const updateBadgeRes = await apiReq('PUT', `/api/auth/users/${workerId}/badges`, seedAdminCookie, {
      hero_credits: 2
    });
    assert.equal(updateBadgeRes.status, 200);
    assert.equal(updateBadgeRes.data.user.hero_credits, 2);

    // Verify GET /api/auth/users includes machine_badge, field_badge, and hero_credits
    const usersListRes = await apiReq('GET', '/api/auth/users', seedAdminCookie);
    assert.equal(usersListRes.status, 200);
    const listedWorker = usersListRes.data.users.find(u => u.id === workerId);
    assert.equal(listedWorker.machine_badge, 1);
    assert.equal(listedWorker.field_badge, 1);
    assert.equal(listedWorker.hero_credits, 2);

    // 4. Test Tier 3 urgent cover (<48h)
    const urgentDate = new Date(Date.now() + 24 * 3600 * 1000).toISOString(); // 24 hours from now
    const urgentEventRes = await apiReq('POST', '/api/events', seedOrgCookie, {
      title: 'Urgent Cover Game Tomorrow',
      location: 'Bushrod Park Field 1',
      event_date: urgentDate
    });
    const urgentId = urgentEventRes.data.eventId;
    const urgentDetail = await apiReq('GET', `/api/events/${urgentId}`, workerCookie);
    assert.equal(urgentDetail.data.event.task_tier, 'tier3');
    const urgentMachineDuty = urgentDetail.data.duties.find(d => d.title.toLowerCase().includes('machine'));

    // Claim urgent shift -> awards +1 hero credit
    const beforeCredits = db.prepare('SELECT hero_credits FROM users WHERE id = ?').get(workerId).hero_credits;
    const urgentClaim = await apiReq('POST', `/api/events/${urgentId}/rsvp`, workerCookie, {
      players_count: 1,
      duty_ids: [urgentMachineDuty.id]
    });
    assert.equal(urgentClaim.status, 200);
    const afterCredits = db.prepare('SELECT hero_credits FROM users WHERE id = ?').get(workerId).hero_credits;
    assert.equal(afterCredits, beforeCredits + 1, 'Claiming urgent cover (<48h) must award +1 Backup Hero Credit');

    // 5. Verify Handbook Section 2.5 documentation
    const handbookMd = fs.readFileSync(path.join(ctx.rootDir, 'HANDBOOK.md'), 'utf8');
    assert.ok(handbookMd.includes('Paid Operations & Fair-Share Task Scheduling Policy'), 'HANDBOOK.md must document Paid Operations Policy');
    assert.ok(handbookMd.includes('5:00 AM on Monday, 12 weeks prior to game day'), 'HANDBOOK.md must document Monday 5:00 AM release trigger');
    assert.ok(handbookMd.includes('Backup Hero Credit'), 'HANDBOOK.md must document Backup Hero Credits');
  });

  await t9.test('T9.22: Unified Backend Parity (Settings, Banned Emails, Comment Deletion, SQL Backup) & Version Sync', async () => {
    // 1. Settings toggle & anonymous guest policy enforcement
    const s0 = await apiReq('GET', '/api/settings');
    assert.equal(s0.status, 200);
    const s1 = await apiReq('PUT', '/api/settings', seedAdminCookie, { require_login_to_rsvp: true });
    assert.equal(s1.status, 200);
    assert.equal(s1.data.require_login_to_rsvp, true);
    const anonBlocked = await apiReq('POST', `/api/events/${sharedEventId}/rsvp`, null, {
      name: 'Blocked Anon',
      email: 'anon-blocked@example.com'
    });
    assert.equal(anonBlocked.status, 401, 'Anonymous RSVP must be blocked when require_login_to_rsvp is enabled');
    await apiReq('PUT', '/api/settings', seedAdminCookie, { require_login_to_rsvp: false });

    // Test appscript_upload_url setting persistence for Google Drive storage
    const appscriptSet = await apiReq('PUT', '/api/settings', seedAdminCookie, {
      appscript_upload_url: 'https://script.google.com/macros/s/test_fake_appscript_id/exec'
    });
    assert.equal(appscriptSet.status, 200, 'Setting appscript_upload_url must return 200');
    assert.equal(appscriptSet.data.appscript_upload_url, 'https://script.google.com/macros/s/test_fake_appscript_id/exec');

    const appscriptGetAnon = await apiReq('GET', '/api/settings');
    assert.equal(appscriptGetAnon.data.appscript_upload_url, undefined, 'Unauthenticated GET /api/settings must not leak appscript_upload_url');
    assert.equal(appscriptGetAnon.data.appscript_configured, true);

    const appscriptGetAdmin = await apiReq('GET', '/api/settings', seedAdminCookie);
    assert.equal(appscriptGetAdmin.data.appscript_upload_url, 'https://script.google.com/macros/s/test_fake_appscript_id/exec');

    // Test POST /api/settings/test-appscript endpoint validation
    const testAppscriptNoAuth = await apiReq('POST', '/api/settings/test-appscript', null, { url: 'https://invalid.com' });
    assert.equal(testAppscriptNoAuth.status, 401, 'Unauthenticated test-appscript call must return 401');

    const testAppscriptInvalidUrl = await apiReq('POST', '/api/settings/test-appscript', seedAdminCookie, { url: 'https://invalid-domain.com/something' });
    assert.equal(testAppscriptInvalidUrl.status, 400, 'Invalid URL format must return 400');
    assert.ok(testAppscriptInvalidUrl.data.error.includes('Expected format'), 'Should return clear URL format error');

    // Reset appscript setting
    await apiReq('PUT', '/api/settings', seedAdminCookie, { appscript_upload_url: '' });

    // 2. Banned emails lifecycle
    const banRes = await apiReq('POST', '/api/auth/banned-emails', seedAdminCookie, {
      email: 'banned-test@example.com',
      reason: 'Automated test ban'
    });
    assert.equal(banRes.status, 200);
    const listBan = await apiReq('GET', '/api/auth/banned-emails', seedAdminCookie);
    assert.equal(listBan.status, 200);
    const foundBan = listBan.data.bannedEmails.find(b => b.email === 'banned-test@example.com');
    assert.ok(foundBan, 'Banned email must appear in list');
    const codeBlocked = await apiReq('POST', '/api/auth/send-code', null, { email: 'banned-test@example.com' });
    assert.equal(codeBlocked.status, 403, 'Banned email must be blocked from requesting login codes');
    const unbanRes = await apiReq('DELETE', `/api/auth/banned-emails/${foundBan.id}`, seedAdminCookie);
    assert.equal(unbanRes.status, 200);

    // 3. Comment creation & organizer/admin deletion
    const cmtRes = await apiReq('POST', `/api/events/${sharedEventId}/comments`, seedPlayerCookie, {
      content: 'Temporary comment for deletion test'
    });
    assert.equal(cmtRes.status, 200);
    const delCmt = await apiReq('DELETE', `/api/events/${sharedEventId}/comments/${cmtRes.data.comment.id}`, seedAdminCookie);
    assert.equal(delCmt.status, 200);

    // 4. SQL database backup export (both BASEBALL_DB and CHAT_DB)
    const cfgRes = await apiReq('GET', '/api/config/public');
    assert.equal(cfgRes.status, 200);
    const communityName = cfgRes.data.communityName;

    const backupRes = await fetch(`${baseUrl}/api/events/admin/backup-db`, {
      headers: { Cookie: seedAdminCookie }
    });
    assert.equal(backupRes.status, 200);
    const sqlDump = await backupRes.text();
    assert.ok(
      sqlDump.includes(`-- ${communityName} Database Backup`) &&
      sqlDump.includes('INSERT OR IGNORE INTO "events"') &&
      !sqlDump.includes('INSERT OR IGNORE INTO "users"'),
      'Scrubbed operational SQL backup must contain backup header and event rows without user PII'
    );

    const chatBackupRes = await fetch(`${baseUrl}/api/events/admin/backup-db?db=chat`, {
      headers: { Cookie: seedAdminCookie }
    });
    assert.equal(chatBackupRes.status, 200);
    const chatSqlDump = await chatBackupRes.text();
    assert.ok(chatSqlDump.includes(`-- ${communityName} Clubhouse (CHAT_DB) Database Backup`) && chatSqlDump.includes('INSERT OR IGNORE INTO "channels"'), 'Chat backup dump must contain CHAT_DB header and channels rows');

    const badBackupRes = await apiReq('GET', '/api/events/admin/backup-db?db=invalid', seedAdminCookie);
    assert.equal(badBackupRes.status, 400, 'Unknown backup db target must return 400');

    // 5. Atomic version stamp synchronization across backend, SW, API client, and HTML assets
    const swSrc = fs.readFileSync(path.join(publicDir, 'sw.js'), 'utf8');
    assert.ok(swSrc.includes(`CACHE_NAME = 'pbf-cache-v${CURRENT_APP_VERSION}'`), 'sw.js CACHE_NAME must match CURRENT_APP_VERSION');
    const apiSrc = fs.readFileSync(path.join(publicDir, 'js', 'api.js'), 'utf8');
    assert.ok(apiSrc.includes(`API.CLIENT_VERSION = '${CURRENT_APP_VERSION}'`) || apiSrc.includes(`CLIENT_VERSION: '${CURRENT_APP_VERSION}'`), 'api.js CLIENT_VERSION must match CURRENT_APP_VERSION');
    for (const entry of fs.readdirSync(publicDir)) {
      if (!entry.endsWith('.html')) continue;
      const html = fs.readFileSync(path.join(publicDir, entry), 'utf8');
      const versions = [...html.matchAll(/\?v=(\d+)/g)].map(m => m[1]);
      assert.ok(versions.length > 0, `${entry} must include ?v= asset cache-busting query strings`);
      for (const v of versions) {
        assert.equal(v, CURRENT_APP_VERSION, `${entry} asset ?v=${v} must match CURRENT_APP_VERSION (${CURRENT_APP_VERSION})`);
      }
    }
  });

  await t9.test('T9.23: Community Art Studio (Pixel Diamond, Equipment Trunk & Dugout Chalkboard)', async () => {
    // 1. Verify art.html exists and contains the three shared art spaces
    const artHtmlPath = path.join(publicDir, 'art.html');
    assert.ok(fs.existsSync(artHtmlPath), 'public/art.html must exist');
    const artHtml = fs.readFileSync(artHtmlPath, 'utf8');
    assert.ok(artHtml.includes('id="pixel-diamond-canvas"'), 'art.html must contain #pixel-diamond-canvas');
    assert.ok(artHtml.includes('id="trunk-canvas-stage"'), 'art.html must contain #trunk-canvas-stage');
    assert.ok(artHtml.includes('id="chalkboard-canvas"'), 'art.html must contain #chalkboard-canvas');
    assert.ok(artHtml.includes('id="art-admin-banner"'), 'art.html must contain #art-admin-banner');
    assert.ok(artHtml.includes('art-admin-only'), 'art.html must contain art-admin-only controls');
    assert.ok(artHtml.includes('/js/art.js'), 'art.html must script-load /js/art.js');
    assert.ok(artHtml.includes('/js/api.js'), 'art.html must script-load /js/api.js');

    // 2. Verify public/js/art.js exists and is valid strict ES6
    const artJsPath = path.join(publicDir, 'js', 'art.js');
    assert.ok(fs.existsSync(artJsPath), 'public/js/art.js must exist');
    const artJsCode = fs.readFileSync(artJsPath, 'utf8');
    assert.ok(!artJsCode.includes('?.'), 'art.js must not contain optional chaining (?.)');
    assert.ok(!artJsCode.includes('??'), 'art.js must not contain nullish coalescing (??)');
    assert.ok(artJsCode.includes('initPixelDiamond'), 'art.js must implement initPixelDiamond');
    assert.ok(artJsCode.includes('initEquipmentTrunk'), 'art.js must implement initEquipmentTrunk');
    assert.ok(artJsCode.includes('initDugoutChalkboard'), 'art.js must implement initDugoutChalkboard');
    assert.ok(artJsCode.includes('setUser'), 'art.js must implement admin setUser');
    assert.ok(artJsCode.includes('window.ArtStudio'), 'art.js must mount window.ArtStudio');

    // 3. Verify Community Art Studio retired from gallery.html & archived in docs
    const galleryHtml = fs.readFileSync(path.join(publicDir, 'gallery.html'), 'utf8');
    assert.ok(!galleryHtml.includes('id="community-art-section"'), 'gallery.html must have retired #community-art-section');
    assert.ok(!galleryHtml.includes('id="pixel-diamond-canvas"'), 'gallery.html must not house #pixel-diamond-canvas');
    assert.ok(!galleryHtml.includes('id="trunk-canvas-stage"'), 'gallery.html must not house #trunk-canvas-stage');

    const archiveDocPath = path.join(ctx.rootDir, 'docs', 'COMMUNITY_ART_STUDIO_ARCHIVE.md');
    assert.ok(fs.existsSync(archiveDocPath), 'docs/COMMUNITY_ART_STUDIO_ARCHIVE.md must exist');
    const archiveDoc = fs.readFileSync(archiveDocPath, 'utf8');
    assert.ok(archiveDoc.includes('Pixel Diamond'), 'archive doc must detail Pixel Diamond');
    assert.ok(archiveDoc.includes('Dugout Chalkboard'), 'archive doc must detail Chalkboard & Sticker Wall');

    const apiJs = fs.existsSync(path.join(publicDir, 'js', 'api', 'ui.js'))
      ? fs.readFileSync(path.join(publicDir, 'js', 'api', 'ui.js'), 'utf8')
      : fs.readFileSync(path.join(publicDir, 'js', 'api.js'), 'utf8');
    assert.ok(apiJs.includes('nav-link-gallery'), 'api.js must render .nav-link-gallery in API.renderNav()');
    assert.ok(apiJs.includes('/gallery.html'), 'api.js must link to /gallery.html');

    const indexHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
    assert.ok(indexHtml.includes('href="/gallery.html"'), 'index.html must include link to /gallery.html');

    // 4. Verify Service Worker on-demand caching & CSS styling
    const swJs = fs.readFileSync(path.join(publicDir, 'sw.js'), 'utf8');
    assert.ok(swJs.includes('caches.open(CACHE_NAME)'), 'sw.js must cache page assets on demand');
    assert.ok(!swJs.includes("'/art.html'") && !swJs.includes("'/js/art.js'"), 'sw.js must defer art assets to on-demand caching');

    const artCss = fs.readFileSync(path.join(publicDir, 'css', 'art.css'), 'utf8');
    assert.ok(artCss.includes('.pixel-canvas-frame'), 'art.css must define .pixel-canvas-frame');
    assert.ok(artCss.includes('.trunk-outer-box'), 'art.css must define .trunk-outer-box');
    assert.ok(artCss.includes('.chalkboard-frame'), 'art.css must define .chalkboard-frame');
  });

  await t9.test('T9.24: Community Photo & Video Gallery (Zero-Login Drop, Remote Image Copy, Chronological Order & Album Bookmarks)', async () => {
    // 1. Verify gallery.html structure & components
    const galleryHtmlPath = path.join(publicDir, 'gallery.html');
    assert.ok(fs.existsSync(galleryHtmlPath), 'public/gallery.html must exist');
    const galleryHtml = fs.readFileSync(galleryHtmlPath, 'utf8');
    assert.ok(galleryHtml.includes('id="album-bookmarks-bar"'), 'gallery.html must contain #album-bookmarks-bar for album bookmarks');
    assert.ok(galleryHtml.includes('id="videos-grid-container"'), 'gallery.html must contain #videos-grid-container');
    assert.ok(galleryHtml.includes('id="photos-albums-container"'), 'gallery.html must contain #photos-albums-container');
    assert.ok(galleryHtml.includes('id="photos-time-ribbon"'), 'gallery.html must contain photo carousel time guidance ribbon');
    assert.ok(galleryHtml.includes('id="videos-time-ribbon"'), 'gallery.html must contain video carousel time guidance ribbon');
    assert.ok(galleryHtml.includes('id="photos-edge-left"'), 'gallery.html must contain left graphical edge hint for earlier/later photos');
    assert.ok(galleryHtml.includes('id="photos-edge-right"'), 'gallery.html must contain right graphical edge hint for earlier/later photos');
    assert.ok(galleryHtml.includes('id="photos-paddle-prev"'), 'gallery.html must contain left paddle for photo carousel');
    assert.ok(galleryHtml.includes('id="photos-paddle-next"'), 'gallery.html must contain right paddle for photo carousel');
    assert.ok(galleryHtml.includes('id="videos-paddle-prev"'), 'gallery.html must contain left paddle for video carousel');
    assert.ok(galleryHtml.includes('id="videos-paddle-next"'), 'gallery.html must contain right paddle for video carousel');
    assert.ok(galleryHtml.includes('id="media-moderation-queue"'), 'gallery.html must contain #media-moderation-queue for admin approval');
    assert.ok(galleryHtml.includes('id="submit-media-section"'), 'gallery.html must contain #submit-media-section');
    assert.ok(galleryHtml.includes('id="media-submit-form"'), 'gallery.html must contain #media-submit-form');
    assert.ok(galleryHtml.includes('id="media-date-input"'), 'gallery.html must ask for approximate date taken');
    assert.ok(galleryHtml.includes('id="gallery-lightbox"'), 'gallery.html must contain #gallery-lightbox modal');
    assert.ok(galleryHtml.includes('id="media-login-required-notice"'), 'gallery.html must contain #media-login-required-notice for when zero-login drops are disabled');
    assert.ok(!galleryHtml.includes('David will approve it'), 'gallery.html must not tell users David will approve uploads before display');
    assert.ok(galleryHtml.includes('published immediately'), 'gallery.html must notify user that uploads publish immediately');
    assert.ok(galleryHtml.includes('/js/gallery.js'), 'gallery.html must load /js/gallery.js');
    assert.ok(galleryHtml.includes('/js/api.js'), 'gallery.html must load /js/api.js');

    // 2. Verify public/js/gallery.js strict ES6 compliance
    const galleryJsPath = path.join(publicDir, 'js', 'gallery.js');
    assert.ok(fs.existsSync(galleryJsPath), 'public/js/gallery.js must exist');
    const galleryJsCode = ['gallery/render.js', 'gallery/upload.js', 'gallery.js'].map((f) => fs.readFileSync(path.join(publicDir, 'js', f), 'utf8')).join('\n');
    assert.ok(!galleryJsCode.includes('?.'), 'gallery.js must not contain optional chaining (?.)');
    assert.ok(!galleryJsCode.includes('??'), 'gallery.js must not contain nullish coalescing (??)');
    assert.ok(galleryJsCode.includes('initGallery'), 'gallery.js must implement initGallery');
    assert.ok(galleryJsCode.includes('renderPendingQueue'), 'gallery.js must implement renderPendingQueue');
    assert.ok(galleryJsCode.includes('renderAlbumBookmarks'), 'gallery.js must implement renderAlbumBookmarks');
    assert.ok(galleryJsCode.includes('renderVideos'), 'gallery.js must implement renderVideos');
    assert.ok(galleryJsCode.includes('renderPhotos'), 'gallery.js must implement renderPhotos');
    assert.ok(galleryJsCode.includes('jumpToAlbum'), 'gallery.js must implement jumpToAlbum');
    assert.ok(galleryJsCode.includes('setupCarouselPaddles'), 'gallery.js must implement setupCarouselPaddles');
    assert.ok(galleryJsCode.includes('updateCarouselEdgeHints'), 'gallery.js must implement updateCarouselEdgeHints');

    // 3. Verify top navigation links & Service Worker
    const apiJs = fs.existsSync(path.join(publicDir, 'js', 'api', 'ui.js'))
      ? fs.readFileSync(path.join(publicDir, 'js', 'api', 'ui.js'), 'utf8')
      : fs.readFileSync(path.join(publicDir, 'js', 'api.js'), 'utf8');
    assert.ok(apiJs.includes('nav-link-gallery'), 'api.js must render .nav-link-gallery in API.renderNav()');
    assert.ok(apiJs.includes('/gallery.html'), 'api.js must link to /gallery.html');

    const indexHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
    assert.ok(indexHtml.includes('href="/gallery.html"'), 'index.html must include static fallback link to /gallery.html');

    const swJs = fs.readFileSync(path.join(publicDir, 'sw.js'), 'utf8');
    assert.ok(swJs.includes('caches.open(CACHE_NAME)'), 'sw.js must cache gallery assets on demand');
    assert.ok(!swJs.includes("'/gallery.html'") && !swJs.includes("'/js/gallery.js'"), 'sw.js must defer gallery assets to on-demand caching');

    const galleryCss = fs.readFileSync(path.join(publicDir, 'css', 'gallery.css'), 'utf8');
    const styleCss = ['style.css', 'style/components.css', 'style/theme-calendar.css', 'style/rsvp-layout.css']
      .map((f) => fs.readFileSync(path.join(publicDir, 'css', f), 'utf8')).join('\n');
    assert.ok(styleCss.includes('.nav-link-gallery'), 'style.css must define .nav-link-gallery');
    assert.ok(galleryCss.includes('.album-bookmarks-scroll'), 'gallery.css must define .album-bookmarks-scroll');
    assert.ok(galleryCss.includes('.album-bookmark-pill'), 'gallery.css must define .album-bookmark-pill');
    assert.ok(galleryCss.includes('.carousel-stage-wrap'), 'gallery.css must define .carousel-stage-wrap');
    assert.ok(galleryCss.includes('.carousel-track'), 'gallery.css must define .carousel-track');
    assert.ok(galleryCss.includes('.carousel-paddle'), 'gallery.css must define .carousel-paddle');
    assert.ok(galleryCss.includes('.carousel-edge-hint'), 'gallery.css must define .carousel-edge-hint');
    assert.ok(galleryCss.includes('.photo-jump-focus'), 'gallery.css must define .photo-jump-focus');
    assert.ok(galleryCss.includes('.photo-card'), 'gallery.css must define .photo-card');
    assert.ok(galleryCss.includes('.video-facade-container'), 'gallery.css must define .video-facade-container');

    // 4. API Acceptance: Query GET /api/media (fresh DB has zero demo media; seed 3 fixture items for ordering tests)
    const getRes = await fetch(`${baseUrl}/api/media`);
    assert.equal(getRes.status, 200, 'GET /api/media must return 200');
    const initialData = await getRes.json();
    assert.ok(Array.isArray(initialData.media), 'GET /api/media must return media array');
    assert.ok(Array.isArray(initialData.albums), 'GET /api/media must return albums array');
    assert.equal(initialData.media.length, 0, 'Fresh DB must start with zero demo media items');

    const insertSeedMedia = db.prepare(`
      INSERT INTO media_items (title, caption, media_type, original_url, file_url, album, date_taken, contributor_name, is_approved)
      VALUES (?, ?, 'youtube', ?, ?, ?, ?, ?, 1)
    `);
    insertSeedMedia.run('Opening Day Highlights', 'First test item', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'Opening Weekend', '2026-08-16', 'Test Fixture');
    insertSeedMedia.run('Mid-Season Recap', 'Second test item', 'https://www.youtube.com/watch?v=L_LUpnjgPso', 'https://www.youtube.com/watch?v=L_LUpnjgPso', 'Mid-Season', '2026-10-12', 'Test Fixture');
    insertSeedMedia.run('Late-Season Highlights', 'Third test item', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'Late-Season', '2026-10-20', 'Test Fixture');

    // 5. Zero-Login Submission with YouTube link (leave YouTube links as links)
    const ytSubmitRes = await fetch(`${baseUrl}/api/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Championship 9th Inning Rally',
        date_taken: '2026-10-26',
        album: 'Fall 2026 Season',
        contributor_name: 'Marcus Rivera'
      })
    });
    assert.equal(ytSubmitRes.status, 200, 'Zero-login YouTube submission must return 200');
    const ytData = await ytSubmitRes.json();
    assert.equal(ytData.item.media_type, 'youtube', 'YouTube submissions must be marked media_type: youtube');
    assert.ok(ytData.item.file_url.includes('youtube.com'), 'YouTube link must be preserved as streaming link');
    assert.equal(ytData.item.date_taken, '2026-10-26', 'Approximate date taken must be saved');
    assert.equal(ytData.item.is_approved, 1, 'Public YouTube submission must publish immediately without manual approval (is_approved=1)');

    // 6. Zero-Login Submission copying remote/Facebook-hosted image ("copy it all")
    const remoteImgUrl = `${baseUrl}/icons/favicon-32x32.png`;
    const copyImgRes = await fetch(`${baseUrl}/api/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: remoteImgUrl,
        title: 'Copied Community Mascot Photo',
        date_taken: '2026-10-12',
        album: 'Bushrod Field Opening',
        contributor_name: 'Sarah Chen'
      })
    });
    assert.equal(copyImgRes.status, 200, 'Copying remote image must return 200');
    const copyData = await copyImgRes.json();
    assert.equal(copyData.item.media_type, 'photo', 'Copied image must be marked media_type: photo');
    assert.ok(copyData.item.file_url.startsWith('/api/media/'), 'Copied image must be served from local /api/media/:id/file route');
    assert.equal(copyData.item.original_url, remoteImgUrl, 'Original external image URL must be preserved');
    assert.equal(copyData.item.is_approved, 1, 'Public photo submission must publish immediately without manual approval (is_approved=1)');

    // Immediately verify submission appears in public gallery and file endpoint without admin approval
    const immediateCheck = await fetch(`${baseUrl}/api/media`);
    const immediateData = await immediateCheck.json();
    assert.ok(immediateData.media.some(m => m.id === copyData.item.id), 'New submission must immediately appear in public gallery');

    const immediateFileCheck = await fetch(`${baseUrl}${copyData.item.file_url}`);
    assert.equal(immediateFileCheck.status, 200, 'Immediately published image file must return 200 to public users');

    // 7. Organizer/Admin Hiding Workflow: Hide item from public timeline via PUT /api/media/:id
    const hideRes = await apiReq('PUT', `/api/media/${copyData.item.id}`, seedOrgCookie, {
      is_approved: 0
    });
    assert.equal(hideRes.status, 200, 'Organizer must be able to hide media item from public timeline');
    assert.equal(hideRes.data.item.is_approved, 0, 'Hidden media item must have is_approved=0');

    // Verify hidden media is excluded from public gallery and unapproved file is 404 for unauthenticated public
    const hiddenCheck = await fetch(`${baseUrl}/api/media`);
    const hiddenData = await hiddenCheck.json();
    assert.ok(!hiddenData.media.some(m => m.id === copyData.item.id), 'Hidden media must NOT be displayed in public gallery');

    // Moderation security check: unauthenticated public request to hidden file returns 404
    const hiddenFileCheck = await fetch(`${baseUrl}${copyData.item.file_url}`);
    assert.equal(hiddenFileCheck.status, 404, 'Hidden media file must return 404 to unauthenticated users');

    // Organizer manager preview can still access hidden media file
    const managerFilePreview = await fetch(`${baseUrl}${copyData.item.file_url}`, {
      headers: { 'Cookie': seedOrgCookie }
    });
    assert.equal(managerFilePreview.status, 200, 'Organizer preview of hidden file must return 200');

    // 8. Organizer restores / republishes hidden media item via PUT /api/media/:id/approve
    const approveRes = await apiReq('PUT', `/api/media/${copyData.item.id}/approve`, seedOrgCookie);
    assert.equal(approveRes.status, 200, 'Organizer must be able to republish hidden media item');

    // Verify serving the copied image binary via GET /api/media/:id/file once restored
    const serveImgRes = await fetch(`${baseUrl}${copyData.item.file_url}`);
    assert.equal(serveImgRes.status, 200, 'Serving restored copied image must return 200');
    assert.ok(serveImgRes.headers.get('content-type').includes('image/'), 'Content-Type must be image');
    const imgBuf = await serveImgRes.arrayBuffer();
    assert.ok(imgBuf.byteLength > 0, 'Copied image binary must have non-zero size');

    // Once restored, it appears in public gallery
    const approvedCheck = await fetch(`${baseUrl}/api/media`);
    const approvedData = await approvedCheck.json();
    assert.ok(approvedData.media.some(m => m.id === copyData.item.id), 'Restored media item must reappear in public gallery');

    // 9. Verify Chronological Ordering (desc vs asc)
    const descRes = await fetch(`${baseUrl}/api/media?order=desc`);
    const descData = await descRes.json();
    for (let i = 0; i < descData.media.length - 1; i++) {
      assert.ok(descData.media[i].date_taken >= descData.media[i + 1].date_taken, 'order=desc must sort dates newest first');
    }

    const ascRes = await fetch(`${baseUrl}/api/media?order=asc`);
    const ascData = await ascRes.json();
    for (let i = 0; i < ascData.media.length - 1; i++) {
      assert.ok(ascData.media[i].date_taken <= ascData.media[i + 1].date_taken, 'order=asc must sort dates oldest first');
    }

    // 10. Organizer/Admin Edit of media item (PUT /api/media/:id)
    const updateRes = await apiReq('PUT', `/api/media/${copyData.item.id}`, seedOrgCookie, {
      title: 'Updated Championship Photo Title',
      caption: 'Updated dramatic dugout celebration caption.',
      album: 'Tournament Highlights',
      date_taken: '2026-10-25',
      contributor_name: 'David Rowland',
      is_approved: 1
    });
    assert.equal(updateRes.status, 200, 'Organizer must be able to update media item metadata via PUT');
    assert.equal(updateRes.data.item.title, 'Updated Championship Photo Title', 'Updated title must be reflected in response');
    assert.equal(updateRes.data.item.album, 'Tournament Highlights', 'Updated album must be reflected in response');

    // Verify GET /api/media?status=all returns all items for managers
    const allMediaRes = await apiReq('GET', '/api/media?status=all', seedOrgCookie);
    assert.equal(allMediaRes.status, 200, 'GET /api/media?status=all must return 200 for manager');
    assert.ok(Array.isArray(allMediaRes.data.media), 'media array must be present');
    assert.ok(allMediaRes.data.media.some(m => m.id === copyData.item.id), 'Updated media item must be in all media list');

    // 11. Organizer/Admin Deletion of media item from carousels (DELETE & POST /api/media/:id/delete)
    const delRes = await apiReq('DELETE', `/api/media/${copyData.item.id}`, seedOrgCookie);
    assert.equal(delRes.status, 200, 'Organizer must be able to delete media item via DELETE');

    // Confirm item is removed from public carousels
    const afterDelRes = await fetch(`${baseUrl}/api/media`);
    const afterDelData = await afterDelRes.json();
    assert.ok(!afterDelData.media.some(m => m.id === copyData.item.id), 'Deleted photo must no longer be present in gallery carousels');

    // 12. Uploader Takedown Workflow:
    // Verify zero-login submission returns delete_token and stores it sha256:-hashed in DB
    assert.ok(ytData.delete_token, 'Zero-login submission must return delete_token');
    const ytDbRow = db.prepare('SELECT delete_token FROM media_items WHERE id = ?').get(ytData.item.id);
    assert.ok(ytDbRow && String(ytDbRow.delete_token).startsWith('sha256:'), 'delete_token must be stored sha256:-hashed in DB');
    assert.notEqual(ytDbRow.delete_token, ytData.delete_token, 'Raw delete_token must not be stored in plaintext');

    // Unauthenticated attempt to delete without token -> 403
    const unauthDelRes = await fetch(`${baseUrl}/api/media/${ytData.item.id}`, { method: 'DELETE' });
    assert.equal(unauthDelRes.status, 403, 'Unauthorized delete attempt without token must return 403');

    // Zero-login uploader takedown using delete token in X-Delete-Token header -> 200
    const tokenDelRes = await fetch(`${baseUrl}/api/media/${ytData.item.id}`, {
      method: 'DELETE',
      headers: { 'X-Delete-Token': ytData.delete_token }
    });
    assert.equal(tokenDelRes.status, 200, 'Uploader must be able to take down submission using delete_token');

    // Verify legacy plaintext delete_token rows still work via constant-time fallback
    const legacyIns = db.prepare(
      "INSERT INTO media_items (title, media_type, file_url, date_taken, is_approved, delete_token, storage_provider) VALUES ('Legacy Token Item', 'youtube', 'https://youtu.be/dQw4w9WgXcQ', '2026-01-01', 1, 'legacy-plain-token-1234', 'local')"
    ).run();
    const legacyDelRes = await fetch(`${baseUrl}/api/media/${legacyIns.lastInsertRowid}`, {
      method: 'DELETE',
      headers: { 'X-Delete-Token': 'legacy-plain-token-1234' }
    });
    assert.equal(legacyDelRes.status, 200, 'Legacy plaintext delete_token must still be accepted');

    // Authenticated non-admin player submits photo and takes it down via session ownership
    const playerUploadRes = await fetch(`${baseUrl}/api/media`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cookie': seedPlayerCookie
      },
      body: JSON.stringify({
        url: remoteImgUrl,
        title: 'Player Uploaded Game Photo',
        date_taken: '2026-10-18',
        album: 'General Community Moments',
        contributor_name: 'Player Contributor'
      })
    });
    assert.equal(playerUploadRes.status, 200, 'Player upload must return 200');
    const playerData = await playerUploadRes.json();
    assert.ok(playerData.item && playerData.item.id, 'Player upload must return created item');

    // Player takes down their own submission via DELETE without requiring organizer/admin role
    const playerTakedownRes = await fetch(`${baseUrl}/api/media/${playerData.item.id}`, {
      method: 'DELETE',
      headers: { 'Cookie': seedPlayerCookie }
    });
    assert.equal(playerTakedownRes.status, 200, 'Signed-in player must be able to take down their own submission');

    // Verify UI components for admin carousel photo and video editing & removal
    const adminHtml = fs.readFileSync(path.join(publicDir, 'admin.html'), 'utf8');
    assert.ok(adminHtml.includes('id="admin-media-carousel-section"'), 'admin.html must contain #admin-media-carousel-section');
    assert.ok(adminHtml.includes('id="admin-media-grid"'), 'admin.html must contain #admin-media-grid');
    assert.ok(adminHtml.includes('admin-media-status-btn'), 'admin.html must include status filter buttons');
    assert.ok(adminHtml.includes('setting-appscript-url'), 'admin.html must contain #setting-appscript-url for Google Drive');
    assert.ok(adminHtml.includes('id="setting-disallow-zero-login-media"'), 'admin.html must contain #setting-disallow-zero-login-media checkbox');

    const adminJs = ['admin/backup.js', 'admin/events-create.js', 'admin/events-tasks.js', 'admin/users-moderation.js', 'admin/content-media.js', 'admin.js']
      .map((f) => fs.readFileSync(path.join(publicDir, 'js', f), 'utf8'))
      .join('\n');
    assert.ok(adminJs.includes('setupMediaCarouselsAdmin'), 'admin.js must implement setupMediaCarouselsAdmin');
    assert.ok(adminJs.includes('appscript_upload_url'), 'admin.js must handle appscript_upload_url');
    assert.ok(adminJs.includes('disallow_zero_login_media'), 'admin.js must handle disallow_zero_login_media policy setting');
    assert.ok(adminJs.includes('btn-admin-hide-media'), 'admin.js must provide btn-admin-hide-media to hide items from public timeline');
    assert.ok(adminJs.includes('btn-admin-remove-media'), 'admin.js must provide btn-admin-remove-media to remove items from carousels');
    assert.ok(adminJs.includes('btn-admin-edit-media'), 'admin.js must provide btn-admin-edit-media to edit items');
    assert.ok(adminJs.includes('admin-media-edit-form'), 'admin.js must provide media edit form');
    assert.ok(adminJs.includes('updateMedia'), 'admin.js must call updateMedia');

    // Verify Admin Toggle: Disallow Zero-Login Community Media Drops
    const enableNoZeroLoginRes = await apiReq('PUT', '/api/settings', seedAdminCookie, { disallow_zero_login_media: true });
    assert.equal(enableNoZeroLoginRes.status, 200, 'Admin must be able to enable disallow_zero_login_media');
    assert.equal(enableNoZeroLoginRes.data.disallow_zero_login_media, true, 'PUT /api/settings must echo disallow_zero_login_media=true');

    const getSettingsRes = await fetch(`${baseUrl}/api/settings`);
    assert.equal(getSettingsRes.status, 200, 'GET /api/settings must return 200');
    const settingsData = await getSettingsRes.json();
    assert.equal(settingsData.disallow_zero_login_media, true, 'GET /api/settings must reflect disallow_zero_login_media=true');

    // Unauthenticated drop must now be rejected with 401
    const blockedZeroLoginRes = await fetch(`${baseUrl}/api/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Blocked Zero Login Video',
        date_taken: '2026-10-27'
      })
    });
    assert.equal(blockedZeroLoginRes.status, 401, 'Zero-login drop must return 401 when disallow_zero_login_media is enabled');

    // Authenticated player drop must still succeed and publish immediately
    const authedDropRes = await apiReq('POST', '/api/media', seedPlayerCookie, {
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      title: 'Signed-In Drop While Zero-Login Disabled',
      date_taken: '2026-10-27'
    });
    assert.equal(authedDropRes.status, 200, 'Signed-in user must still be able to post media when zero-login is disabled');
    assert.equal(authedDropRes.data.item.is_approved, 1, 'Signed-in user media must publish immediately');
    await apiReq('DELETE', `/api/media/${authedDropRes.data.item.id}`, seedPlayerCookie);

    // Restore default setting (allow zero-login drops)
    const disableNoZeroLoginRes = await apiReq('PUT', '/api/settings', seedAdminCookie, { disallow_zero_login_media: false });
    assert.equal(disableNoZeroLoginRes.status, 200, 'Admin must be able to re-enable zero-login drops');

    assert.ok(galleryHtml.includes('id="lightbox-delete-btn"'), 'gallery.html must provide #lightbox-delete-btn in lightbox modal');
    assert.ok(galleryHtml.includes('id="user-submissions-container"'), 'gallery.html must provide #user-submissions-container');
    assert.ok(galleryJsCode.includes('btn-delete-photo'), 'gallery.js must wire .btn-delete-photo');
    assert.ok(galleryJsCode.includes('btn-delete-video'), 'gallery.js must wire .btn-delete-video');
    assert.ok(galleryJsCode.includes('canUserDeleteMedia'), 'gallery.js must wire canUserDeleteMedia');
    assert.ok(galleryJsCode.includes('getMySubmissions'), 'gallery.js must wire getMySubmissions');
  });

  await t9.test('T9.25: Rainout and Reopen Email Notifications Relative Date Accuracy', async () => {
    const { sendRainoutEmail, sendReopenEmail } = await import('../../src/app/mailer.js');

    let sentPayload = null;
    const mockEnv = {
      APP_NAME: 'Sunday Pickup Baseball Test',
      RESEND_API_KEY: 'mock-key'
    };

    const origFetch = global.fetch;
    global.fetch = async (url, opts) => {
      if (typeof url === 'string' && url.includes('api.resend.com')) {
        sentPayload = JSON.parse(opts.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 'mock-msg-id' })
        };
      }
      return origFetch(url, opts);
    };

    try {
      const mockEvent = {
        id: 999,
        title: 'Bushrod Sunday Pickup Baseball',
        event_date: '2026-11-15T12:00:00.000Z',
        location: 'Bushrod Park - Field 1'
      };

      // Test sendRainoutEmail
      await sendRainoutEmail(mockEnv, 'https://pickupbaseballfoundation.org', {
        email: 'player@example.com',
        name: 'Alex Rivera',
        event: mockEvent,
        note: 'Forecast calls for 0.8 inches of rain',
        managementToken: 'test-token'
      });

      assert.ok(sentPayload, 'sendRainoutEmail must dispatch email payload');
      assert.ok(!sentPayload.text.includes("Today's pickup baseball game"), 'Rainout email text must not assume event is today');
      assert.ok(!sentPayload.html.includes("Today's pickup baseball game"), 'Rainout email HTML must not assume event is today');
      assert.ok(sentPayload.text.includes('The pickup baseball game scheduled for'), 'Rainout text must state the game is scheduled for that day');
      assert.ok(sentPayload.html.includes('The pickup baseball game scheduled for'), 'Rainout HTML must state the game is scheduled for that day');
      assert.ok(sentPayload.text.includes('commitments you made for this game are excused'), 'Task commitments must refer to this game, not today');
      assert.ok(sentPayload.html.includes('commitments are excused for this game'), 'HTML commitments must refer to this game, not today');

      // Test sendReopenEmail
      sentPayload = null;
      await sendReopenEmail(mockEnv, 'https://pickupbaseballfoundation.org', {
        email: 'player@example.com',
        name: 'Alex Rivera',
        event: mockEvent,
        note: 'Clouds passed, infield is chalked and ready',
        managementToken: 'test-token'
      });

      assert.ok(sentPayload, 'sendReopenEmail must dispatch email payload');
      assert.ok(!sentPayload.text.includes("today's pickup baseball game is BACK ON"), 'Reopen email text must not assume event is today');
      assert.ok(!sentPayload.html.includes("today's game"), 'Reopen email HTML must not assume event is today');
      assert.ok(sentPayload.text.includes('the pickup baseball game scheduled for'), 'Reopen text must refer to scheduled date');
      assert.ok(sentPayload.html.includes('the pickup baseball game scheduled for'), 'Reopen HTML must refer to scheduled date');
    } finally {
      global.fetch = origFetch;
    }
  });

  await t9.test('T9.26: ZAP DAST Security Hardening (Global Headers, 0-Byte Redirects & Cross-Domain Policy)', async () => {
    // 1. Verify crossdomain.xml & clientaccesspolicy.xml exist and restrict access
    const crossdomainPath = path.join(publicDir, 'crossdomain.xml');
    const clientaccessPath = path.join(publicDir, 'clientaccesspolicy.xml');
    assert.ok(fs.existsSync(crossdomainPath), 'crossdomain.xml must exist');
    assert.ok(fs.existsSync(clientaccessPath), 'clientaccesspolicy.xml must exist');

    const crossdomainContent = fs.readFileSync(crossdomainPath, 'utf8');
    assert.ok(crossdomainContent.includes('permitted-cross-domain-policies="none"'), 'crossdomain.xml must forbid cross-domain policies');

    // 2. Verify security headers on standard API response
    const apiRes = await fetch(`${baseUrl}/api/version`);
    assert.equal(apiRes.status, 200);
    assert.equal(apiRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(apiRes.headers.get('x-frame-options'), 'DENY');
    assert.ok(apiRes.headers.get('strict-transport-security'), 'HSTS header must be set');
    assert.ok(apiRes.headers.get('content-security-policy'), 'CSP header must be set');
    assert.ok(apiRes.headers.get('content-security-policy').includes("object-src 'none'"), 'CSP must restrict object-src to none');

    // 3. Verify security headers on 404 API response
    const notFoundRes = await fetch(`${baseUrl}/api/non-existent-endpoint`);
    assert.equal(notFoundRes.status, 404);
    assert.equal(notFoundRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(notFoundRes.headers.get('x-frame-options'), 'DENY');
    assert.ok(notFoundRes.headers.get('strict-transport-security'), 'HSTS header must be set on 404');
    assert.ok(notFoundRes.headers.get('content-security-policy'), 'CSP header must be set on 404');
    assert.ok(notFoundRes.headers.get('content-security-policy').includes("object-src 'none'"), '404 CSP must restrict object-src to none');

    // 4. Verify 301 redirects return 0 content-length / empty body
    const redirectRes = await fetch(`${baseUrl}/handbook`, { redirect: 'manual' });
    assert.equal(redirectRes.status, 301);
    assert.equal(redirectRes.headers.get('location'), '/handbook.html');
    assert.equal(redirectRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(redirectRes.headers.get('x-frame-options'), 'DENY');
    const redirectBody = await redirectRes.text();
    assert.equal(redirectBody.length, 0, 'Redirect response must have 0-byte body to avoid information leak flags');

    // 5. Verify Cookie Disclaimer, security.txt, and object-src in public assets
    const headersFile = fs.readFileSync(path.join(publicDir, '_headers'), 'utf8');
    assert.ok(headersFile.includes("object-src 'none'"), '_headers CSP must contain object-src none');
    assert.ok(headersFile.includes('/.well-known/security.txt'), '_headers must configure /.well-known/security.txt');
    const securityTxtPath = path.join(publicDir, '.well-known', 'security.txt');
    assert.ok(fs.existsSync(securityTxtPath), 'public/.well-known/security.txt must exist');
    const securityTxt = fs.readFileSync(securityTxtPath, 'utf8');
    assert.ok(securityTxt.includes('Contact: mailto:'), 'security.txt must specify a Contact address');
    assert.ok(securityTxt.includes('Expires:'), 'security.txt must specify an Expires timestamp');
    assert.ok(fs.existsSync(path.resolve(ctx.rootDir, 'SECURITY.md')), 'SECURITY.md must exist');
    const apiSrc = ['theme-banner.js', 'ui.js']
      .map((f) => fs.readFileSync(path.join(publicDir, 'js', 'api', f), 'utf8')).join('\n');
    assert.ok(apiSrc.includes('footer-security-badges'), 'api.js footer must render security verification badges');
    assert.ok(apiSrc.includes('ssllabs.com/ssltest/analyze.html'), 'api.js footer must link to SSL Labs report');
    assert.ok(apiSrc.includes('developer.mozilla.org/en-US/observatory/analyze'), 'api.js footer must link to Mozilla HTTP Observatory');
    assert.ok(apiSrc.includes('securityheaders.com') && apiSrc.includes('<span>📋 Security Headers</span><span class="footer-security-grade">A+</span>'), 'api.js footer Security Headers badge must show A+ grade');
    assert.ok(apiSrc.includes('<span>✅ CodeQL &amp; Policy</span><span class="footer-security-grade">0 Advisories</span>'), 'api.js footer CodeQL & Policy badge must show status pill');
    assert.ok(apiSrc.includes('<span>security.txt</span><span class="footer-security-grade">Valid</span>'), 'api.js footer security.txt badge must show Valid pill');
    assert.ok(headersFile.includes('upgrade-insecure-requests;'), '_headers CSP must contain upgrade-insecure-requests');

    const apiJs = apiSrc;
    assert.ok(apiJs.includes('renderCookieNotice'), 'api.js must provide renderCookieNotice');
    assert.ok(apiJs.includes('cookie-notice-banner'), 'api.js must render cookie-notice-banner');
  });

  await t9.test('T9.27: Batting Practice (BP) Order Signup Sheet Lifecycle & Permissions', async () => {
    // 1. Verify static HTML & JS integration
    const eventHtml = fs.readFileSync(path.join(publicDir, 'event.html'), 'utf8');
    assert.ok(eventHtml.includes('id="bp-order-section"'), 'event.html must include bp-order-section');
    assert.ok(eventHtml.includes('id="bp-slots-grid"'), 'event.html must include bp-slots-grid');
    assert.ok(eventHtml.includes('id="bp-signup-modal"'), 'event.html must include bp-signup-modal');
    assert.ok(eventHtml.includes('id="rsvp-bp-signup"'), 'event.html must include rsvp-bp-signup checkbox');

    const eventJs = ['event/roster.js', 'event/rsvp.js', 'event/organizer.js', 'event/bp.js', 'event.js']
      .map((rel) => fs.readFileSync(path.join(publicDir, 'js', rel), 'utf8'))
      .join('\n');
    assert.ok(eventJs.includes('function renderBpOrder'), 'event.js must define renderBpOrder');
    assert.ok(eventJs.includes('function openBpModal'), 'event.js must define openBpModal');
    assert.ok(eventJs.includes('function setupBpOrderUi'), 'event.js must define setupBpOrderUi');

    const apiJs = fs.existsSync(path.join(publicDir, 'js', 'api', 'endpoints.js'))
      ? fs.readFileSync(path.join(publicDir, 'js', 'api', 'endpoints.js'), 'utf8')
      : fs.readFileSync(path.join(publicDir, 'js', 'api.js'), 'utf8');
    assert.ok(apiJs.includes('getBpOrder'), 'api.js must provide getBpOrder');
    assert.ok(apiJs.includes('postBpSignup'), 'api.js must provide postBpSignup');
    assert.ok(apiJs.includes('updateBpSignup'), 'api.js must provide updateBpSignup');
    assert.ok(apiJs.includes('deleteBpSignup'), 'api.js must provide deleteBpSignup');
    assert.ok(apiJs.includes('clearBpOrder'), 'api.js must provide clearBpOrder');

    // 2. Create a test event for BP order testing using organizer session
    const createEvRes = await fetch(`${baseUrl}/api/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cookie': seedOrgCookie },
      body: JSON.stringify({
        title: 'BP Order Test Game',
        location: 'Bushrod Park Field 1',
        event_date: new Date(Date.now() + 86400000 * 5).toISOString(),
        use_default_duties: true
      })
    });
    assert.equal(createEvRes.status, 200);
    const { event: bpEvent } = await createEvRes.json();
    assert.ok(bpEvent && bpEvent.id);

    // 3. GET event details (anonymous) - verify bp_signups is empty and canViewBpOrder is false
    const getEvRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}`);
    assert.equal(getEvRes.status, 200);
    const evData = await getEvRes.json();
    assert.ok(Array.isArray(evData.bp_signups), 'bp_signups must be an array');
    assert.equal(evData.bp_signups.length, 0);
    assert.equal(evData.canViewBpOrder, false, 'Anonymous viewer must have canViewBpOrder = false');

    // 4. Standalone GET /api/events/:id/bp-order must require authentication (401)
    const anonBpRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order`);
    assert.equal(anonBpRes.status, 401, 'Anonymous GET /bp-order must return 401');

    const getBpRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order`, {
      headers: { 'Cookie': seedPlayerCookie }
    });
    assert.equal(getBpRes.status, 200);
    const bpData = await getBpRes.json();
    assert.equal(bpData.event_id, bpEvent.id);
    assert.deepEqual(bpData.bp_signups, []);

    // 5. Player 1 claims Slot #1
    const p1ClaimRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cookie': seedPlayerCookie },
      body: JSON.stringify({
        slot_number: 1,
        notes: 'Lefty pull hitter'
      })
    });
    assert.equal(p1ClaimRes.status, 200);
    const p1Claim = await p1ClaimRes.json();
    assert.equal(p1Claim.success, true);
    assert.equal(p1Claim.slot_number, 1);
    const p1SignupId = p1Claim.signup_id;
    assert.ok(p1SignupId);

    // 6. Player 2 attempt to claim Slot #1 -> 400 slot already claimed
    const p2DoubleRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        player_name: 'Jordan Guest',
        slot_number: 1
      })
    });
    assert.equal(p2DoubleRes.status, 400);
    const p2DoubleErr = await p2DoubleRes.json();
    assert.ok(p2DoubleErr.error.includes('already claimed'));

    // 7. Player 2 claims open Slot #2
    const p2ClaimRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        player_name: 'Jordan Guest',
        slot_number: 2,
        notes: 'Round 1 warmup'
      })
    });
    assert.equal(p2ClaimRes.status, 200);
    const p2Claim = await p2ClaimRes.json();
    assert.equal(p2Claim.success, true);
    assert.equal(p2Claim.slot_number, 2);
    assert.ok(p2Claim.signup_id, 'Guest BP signup must return signup_id');

    // 8. Player 1 moves to Slot #5 via POST
    const p1MoveRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cookie': seedPlayerCookie },
      body: JSON.stringify({
        slot_number: 5,
        notes: 'Moved to round 1 anchor'
      })
    });
    assert.equal(p1MoveRes.status, 200);
    const p1Move = await p1MoveRes.json();
    assert.equal(p1Move.slot_number, 5);

    // Verify Slot #1 is now open and Slot #5 is occupied (signed-in sees it; anonymous must NOT)
    const anonCheckOrderRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order`);
    assert.equal(anonCheckOrderRes.status, 401, 'Anonymous user must be blocked from GET /bp-order');
    const anonEvAfterClaim = await (await fetch(`${baseUrl}/api/events/${bpEvent.id}`)).json();
    assert.equal(anonEvAfterClaim.bp_signups.length, 0, 'Anonymous GET /events/:id must NOT leak bp_signups');
    assert.equal(anonEvAfterClaim.bpCount, 2, 'Aggregate bpCount may reflect count without exposing player names');

    const checkOrderRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order`, {
      headers: { 'Cookie': seedPlayerCookie }
    });
    assert.equal(checkOrderRes.status, 200);
    const { bp_signups: currentSignups } = await checkOrderRes.json();
    assert.equal(currentSignups.length, 2);
    assert.equal(currentSignups.some(s => s.slot_number === 1), false, 'Slot 1 must now be open');
    assert.equal(currentSignups.some(s => s.slot_number === 5), true, 'Slot 5 must be claimed by Player 1');

    // 9. Update notes via PUT
    const updateRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order/${p1SignupId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Cookie': seedPlayerCookie },
      body: JSON.stringify({
        notes: 'Hits righty, prefers fastballs'
      })
    });
    assert.equal(updateRes.status, 200);

    // 10. Unauthorized user attempt to edit Player 1 slot -> 403
    const unauthPut = await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order/${p1SignupId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        player_name: 'Hijacker',
        notes: 'Unauthorized edit'
      })
    });
    assert.equal(unauthPut.status, 403);

    // 11. RSVP with bp_signup: true auto-claims next open slot (Slot #1)
    const rsvpWithBpRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}/rsvp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Alex Slugger',
        email: 'slugger_alex_test@example.com',
        players_count: 1,
        bp_signup: true
      })
    });
    assert.equal(rsvpWithBpRes.status, 200);
    const rsvpBpData = await rsvpWithBpRes.json();
    assert.ok(rsvpBpData.message.includes('Batting Practice slot #1'));

    // Verify 3 signups exist now when signed in (peer Member sees First L., Organizer sees full name, anonymous blocked)
    const orderAfterRsvp = await (await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order`, {
      headers: { 'Cookie': seedPlayerCookie }
    })).json();
    assert.equal(orderAfterRsvp.bp_signups.length, 3);
    const slot1Occupant = orderAfterRsvp.bp_signups.find(s => s.slot_number === 1);
    assert.ok(slot1Occupant && slot1Occupant.player_name === 'Alex S.', 'Peer Member must see abbreviated First L. for unconsented BP player');

    const orgOrderAfterRsvp = await (await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order`, {
      headers: { 'Cookie': seedOrgCookie }
    })).json();
    const orgSlot1Occupant = orgOrderAfterRsvp.bp_signups.find(s => s.slot_number === 1);
    assert.ok(orgSlot1Occupant && orgSlot1Occupant.player_name.includes('Alex Slugger'), 'Organizer must see full BP player name');

    // Verify invite-only event batting order blocks uninvited signed-in users (403) and allows invited/organizer (200)
    const privBpCreate = await apiReq('POST', '/api/events', seedOrgCookie, {
      title: 'Private Invite-Only BP Game',
      location: 'Secret Diamond',
      event_date: new Date(Date.now() + 86400000 * 6).toISOString(),
      allowed_emails: ['vip_bp_only@sundaypickup.org']
    });
    assert.equal(privBpCreate.status, 200);
    const privBpId = privBpCreate.data.eventId;
    const privBpUninvited = await fetch(`${baseUrl}/api/events/${privBpId}/bp-order`, {
      headers: { 'Cookie': seedPlayerCookie }
    });
    assert.equal(privBpUninvited.status, 403, 'Uninvited signed-in user must get 403 on invite-only /bp-order');
    const privBpOrg = await fetch(`${baseUrl}/api/events/${privBpId}/bp-order`, {
      headers: { 'Cookie': seedOrgCookie }
    });
    assert.equal(privBpOrg.status, 200, 'Organizer/invited user must get 200 on invite-only /bp-order');

    // Verify Attendee Roster terminology & BP privacy gate in UI files
    const apiI18nJs = fs.existsSync(path.join(publicDir, 'js', 'api', 'i18n.js'))
      ? fs.readFileSync(path.join(publicDir, 'js', 'api', 'i18n.js'), 'utf8')
      : apiJs;
    assert.ok(eventHtml.includes('Attendee Roster'), 'event.html must label roster as Attendee Roster');
    assert.ok(eventJs.includes('Attendee Roster is Private') && eventJs.includes('Non-Playing'), 'event.js must use Attendee Roster and Non-Playing guest labels');
    assert.ok(eventJs.includes('Batting Practice Order is Private'), 'event.js must hide BP grid behind login privacy gate when signed out');
    assert.ok(apiI18nJs.includes('"event.roster_private_title": "Attendee Roster is Private"'), 'api.js EN_DICT must label private roster as Attendee Roster');

    // 12. Delete / withdraw from BP slot
    const deleteRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order/${p1SignupId}`, {
      method: 'DELETE',
      headers: { 'Cookie': seedPlayerCookie }
    });
    assert.equal(deleteRes.status, 200);

    // 13. Organizer clear order
    const clearRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order/clear`, {
      method: 'POST',
      headers: { 'Cookie': seedOrgCookie }
    });
    assert.equal(clearRes.status, 200);
    const clearedOrder = await (await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order`, {
      headers: { 'Cookie': seedOrgCookie }
    })).json();
    assert.equal(clearedOrder.bp_signups.length, 0);

    // 14. Call rainout and verify BP signup returns 400
    await fetch(`${baseUrl}/api/events/${bpEvent.id}/rainout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cookie': seedOrgCookie },
      body: JSON.stringify({ rainout_note: 'Standing water on diamond.' })
    });
    const rainoutBpRes = await fetch(`${baseUrl}/api/events/${bpEvent.id}/bp-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cookie': seedPlayerCookie },
      body: JSON.stringify({ slot_number: 1 })
    });
    assert.equal(rainoutBpRes.status, 400);
    const rainoutBpErr = await rainoutBpRes.json();
    assert.ok(rainoutBpErr.error.includes('rain'));

    // Cleanup test event
    await fetch(`${baseUrl}/api/events/${bpEvent.id}`, {
      method: 'DELETE',
      headers: { 'Cookie': seedAdminCookie }
    });
  });
};
