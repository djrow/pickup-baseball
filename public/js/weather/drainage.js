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
 * @fileoverview Weather Service — Sunlight & Field Drainage Heuristics.
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 */

(function (/** @type {any} */ root) {
  'use strict';
  var W = root._WeatherInternal = root._WeatherInternal || {};
  function buildDailyForecast(d, h, t, k) { return W.buildDailyForecast(d, h, t, k); }
  function getWeatherCodeInfo(c) { return W.getWeatherCodeInfo(c); }

  function degreesToCompass(deg) {
    if (deg == null || isNaN(Number(deg))) return '';
    var dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    var idx = Math.round((((Number(deg) % 360) + 360) % 360) / 45) % 8;
    return dirs[idx];
  }

  /**
   * Helper: Format ISO local time string (YYYY-MM-DDTHH:MM) to "4:51 PM"
   */
  function formatLocalClockTime(isoLocal, offsetMinutes) {
    if (!isoLocal || String(isoLocal).indexOf('T') === -1) return '';
    var tParts = String(isoLocal).split('T')[1].split(':');
    var hh = parseInt(tParts[0], 10);
    var mm = parseInt(tParts[1] || '0', 10);
    if (isNaN(hh) || isNaN(mm)) return '';
    var totalMin = (hh * 60 + mm + (offsetMinutes || 0) + 1440) % 1440;
    var outH = Math.floor(totalMin / 60);
    var outM = totalMin % 60;
    var ampm = outH >= 12 ? 'PM' : 'AM';
    var h12 = outH % 12;
    if (h12 === 0) h12 = 12;
    return h12 + ':' + (outM < 10 ? '0' : '') + outM + ' ' + ampm;
  }

  /**
   * Estimate Sunlight Brightness & Warmth quality for the 12 PM - 4 PM game window
   * using cloud cover (weighted by cloud altitude), direct solar radiation, golden hour & sunset.
   */
  function calculateSunlightForecast(hourlyData, targetIdx, dailyData, targetDateKey) {
    var clouds = (hourlyData && Array.isArray(hourlyData.cloud_cover)) ? hourlyData.cloud_cover : null;
    var cloudLow = (hourlyData && Array.isArray(hourlyData.cloud_cover_low)) ? hourlyData.cloud_cover_low : null;
    var cloudMid = (hourlyData && Array.isArray(hourlyData.cloud_cover_mid)) ? hourlyData.cloud_cover_mid : null;
    var cloudHigh = (hourlyData && Array.isArray(hourlyData.cloud_cover_high)) ? hourlyData.cloud_cover_high : null;
    var directRad = (hourlyData && Array.isArray(hourlyData.direct_radiation)) ? hourlyData.direct_radiation : null;
    var apparentArr = (hourlyData && Array.isArray(hourlyData.apparent_temperature)) ? hourlyData.apparent_temperature : null;
    var windSpdArr = (hourlyData && Array.isArray(hourlyData.wind_speed_10m)) ? hourlyData.wind_speed_10m : null;
    var windDirArr = (hourlyData && Array.isArray(hourlyData.wind_direction_10m)) ? hourlyData.wind_direction_10m : null;
    var precipArr = (hourlyData && Array.isArray(hourlyData.precipitation)) ? hourlyData.precipitation : [];
    var codeArr = (hourlyData && Array.isArray(hourlyData.weathercode)) ? hourlyData.weathercode : [];
    var tempArr = (hourlyData && Array.isArray(hourlyData.temperature_2m)) ? hourlyData.temperature_2m : [];

    var sunsetRaw = '';
    var uvMax = null;
    if (dailyData && Array.isArray(dailyData.time) && targetDateKey) {
      var dIdx = dailyData.time.indexOf(targetDateKey);
      if (dIdx !== -1) {
        if (Array.isArray(dailyData.sunset) && dailyData.sunset[dIdx]) sunsetRaw = dailyData.sunset[dIdx];
        if (Array.isArray(dailyData.uv_index_max) && dailyData.uv_index_max[dIdx] != null) {
          uvMax = Math.round(Number(dailyData.uv_index_max[dIdx]));
        }
      }
    }
    var sunsetLabel = sunsetRaw ? formatLocalClockTime(sunsetRaw, 0) : '';
    var goldenHourLabel = sunsetRaw ? formatLocalClockTime(sunsetRaw, -60) : '';
    var sunsetMinutes = -1;
    if (sunsetRaw && String(sunsetRaw).indexOf('T') !== -1) {
      var sp = String(sunsetRaw).split('T')[1].split(':');
      var sh = parseInt(sp[0], 10);
      var sm = parseInt(sp[1] || '0', 10);
      if (!isNaN(sh) && !isNaN(sm)) sunsetMinutes = sh * 60 + sm;
    }

    var hours = [];
    var slotLabels = ['12p', '1p', '2p', '3p'];
    var slotHours24 = [12, 13, 14, 15];
    for (var offset = 0; offset < 4; offset++) {
      var idx = targetIdx + offset;
      var code = idx < codeArr.length ? (codeArr[idx] || 0) : 0;
      var rain = idx < precipArr.length ? (Number(precipArr[idx]) || 0) : 0;
      var temp = idx < tempArr.length && tempArr[idx] != null ? Math.round(Number(tempArr[idx])) : null;
      var feelsLike = (apparentArr && idx < apparentArr.length && apparentArr[idx] != null)
        ? Math.round(Number(apparentArr[idx]))
        : temp;

      // Estimate effective cloud shading (low/mid marine clouds block far more warming sun than high cirrus)
      var effCloud;
      if (cloudLow && cloudMid && cloudHigh && cloudLow[idx] != null && cloudMid[idx] != null && cloudHigh[idx] != null) {
        var cL = Number(cloudLow[idx]) || 0;
        var cM = Number(cloudMid[idx]) || 0;
        var cH = Number(cloudHigh[idx]) || 0;
        effCloud = Math.min(100, Math.round(cL * 0.95 + cM * 0.65 + cH * 0.30));
      } else if (clouds && clouds[idx] != null) {
        effCloud = Math.min(100, Math.max(0, Math.round(Number(clouds[idx]) || 0)));
      } else {
        // Fallback from WMO code when cloud_cover absent (e.g. minimal unit tests)
        if (code === 0) effCloud = 5;
        else if (code === 1) effCloud = 22;
        else if (code === 2) effCloud = 50;
        else if (code === 3 || code >= 45) effCloud = 90;
        else effCloud = 40;
      }

      var cloudBright = Math.max(0, Math.min(100, 100 - effCloud));
      var brightness = cloudBright;
      if (directRad && directRad[idx] != null) {
        var radNorm = Math.max(0, Math.min(100, Math.round((Number(directRad[idx]) / 520) * 100)));
        brightness = Math.round(cloudBright * 0.55 + radNorm * 0.45);
      }

      var isGolden = sunsetMinutes > 0 && ((slotHours24[offset] * 60 + 30) >= (sunsetMinutes - 70));
      var label;
      var tone;
      if (rain >= 0.04) {
        label = 'Rain / Dim';
        tone = 'overcast';
      } else if (isGolden && brightness >= 45) {
        label = 'Golden Hour';
        tone = 'golden';
      } else if (brightness >= 78) {
        label = 'Full Bright Sun';
        tone = 'bright';
      } else if (brightness >= 58) {
        label = 'Mostly Sunny';
        tone = 'bright';
      } else if (brightness >= 36) {
        label = 'Half Sun';
        tone = 'filtered';
      } else if (brightness >= 18) {
        label = 'Mostly Cloudy';
        tone = 'cloudy';
      } else {
        label = 'Solid Overcast';
        tone = 'overcast';
      }

      hours.push({
        label: slotLabels[offset],
        hour24: slotHours24[offset],
        brightness: brightness,
        cloudPct: effCloud,
        rain: rain,
        rainFormatted: rain.toFixed(2) + '"',
        temp: temp,
        feelsLike: feelsLike,
        skyLabel: label,
        tone: tone,
        isGolden: isGolden
      });
    }

    // Build human summary highlighting sun-warmth feel & transitions (e.g. overcast -> bright at 2 PM)
    var avgBright = Math.round((hours[0].brightness + hours[1].brightness + hours[2].brightness + hours[3].brightness) / 4);
    var earlyAvg = (hours[0].brightness + hours[1].brightness) / 2;
    var lateAvg = (hours[2].brightness + hours[3].brightness) / 2;
    var headline;
    var subtext;
    var level;

    if (earlyAvg < 38 && lateAvg >= 60) {
      var brightHr = hours[2].brightness >= 58 ? '2 PM' : '3 PM';
      headline = 'Brightens at ' + brightHr;
      subtext = 'Cloudy early, then warm bright sun';
      level = 'bright';
    } else if (earlyAvg >= 62 && lateAvg < 38) {
      var cloudHr = hours[2].brightness < 42 ? '2 PM' : '3 PM';
      headline = 'Clouds In at ' + cloudHr;
      subtext = 'Bright early, cooler & dim later';
      level = 'filtered';
    } else if (avgBright >= 75) {
      headline = 'Full Bright Sun';
      subtext = 'Warm in the sun · shades & sunscreen';
      level = 'bright';
    } else if (avgBright >= 55) {
      headline = 'Mostly Sunny';
      subtext = 'Bright & warm with light cloud cover';
      level = 'bright';
    } else if (avgBright >= 35) {
      headline = 'Half Sun · Filtered';
      subtext = 'Warm in sun breaks · light layer handy';
      level = 'filtered';
    } else if (avgBright >= 18) {
      headline = 'Mostly Cloudy';
      subtext = 'Sun mostly blocked · feels cooler';
      level = 'cloudy';
    } else {
      headline = 'Solid Overcast';
      subtext = 'No direct sun · bring a warm layer';
      level = 'overcast';
    }

    var noonWindSpeed = (windSpdArr && targetIdx < windSpdArr.length && windSpdArr[targetIdx] != null)
      ? Math.round(Number(windSpdArr[targetIdx]))
      : null;
    var noonWindDir = (windDirArr && targetIdx < windDirArr.length && windDirArr[targetIdx] != null)
      ? degreesToCompass(windDirArr[targetIdx])
      : '';
    var noonFeelsLike = hours[0] && hours[0].feelsLike != null ? hours[0].feelsLike : null;

    return {
      headline: headline,
      subtext: subtext,
      level: level,
      avgBrightness: avgBright,
      uvMax: uvMax,
      goldenHour: goldenHourLabel,
      sunset: sunsetLabel,
      windSpeedMph: noonWindSpeed,
      windDir: noonWindDir,
      feelsLike: noonFeelsLike,
      hours: hours
    };
  }

  /**
   * Run the Field Drainage & Surface Moisture Heuristic
   */
  function calculateFieldDrainage(hourlyData, targetHourKey, dailyData) {
    if (!hourlyData || !hourlyData.time || !Array.isArray(hourlyData.time)) {
      return null;
    }

    var times = hourlyData.time;
    var targetIdx = times.indexOf(targetHourKey);

    // If targetHourKey is not found, attempt closest match on the same date at 12:00
    if (targetIdx === -1 && targetHourKey) {
      var datePrefix = targetHourKey.split('T')[0];
      targetIdx = times.indexOf(datePrefix + 'T12:00');
      if (targetIdx === -1) {
        for (var t = 0; t < times.length; t++) {
          if (times[t].indexOf(datePrefix) === 0) {
            targetIdx = t;
            break;
          }
        }
      }
    }

    if (targetIdx === -1) {
      return {
        available: false,
        reason: 'Outside forecast horizon (10-day weather forecast activates closer to game)',
        message: '10-day forecast activates closer to game'
      };
    }

    // Build 5-day daily breakdown (event day & 4 previous days)
    var targetDateKey = targetHourKey ? targetHourKey.split('T')[0] : null;
    var dailyForecast = buildDailyForecast(dailyData, hourlyData, targetDateKey);

    var total5DayRain = 0;
    var todayForecast = null;
    for (var di = 0; di < dailyForecast.length; di++) {
      total5DayRain += dailyForecast[di].rain;
      if (dailyForecast[di].isToday) {
        todayForecast = dailyForecast[di];
      }
    }
    total5DayRain = Math.round(total5DayRain * 100) / 100;

    var gameTemp = Math.round(hourlyData.temperature_2m[targetIdx]);
    var gameCode = hourlyData.weathercode[targetIdx];
    var gameWeather = getWeatherCodeInfo(gameCode);

    // Slice up to 5 days (120 hours) prior to game start for full drainage lookback,
    // while keeping the 24-hour immediate slice for hourlyBreakdown compatibility,
    // and extend through 6:00 PM on the day of the event (18:00)
    var lookbackStartIdx = targetIdx - W.HEURISTIC_CONFIG.LOOKBACK_HOURS;
    if (lookbackStartIdx < 0) lookbackStartIdx = 0;

    var startIdx24h = targetIdx - 24;
    if (startIdx24h < 0) startIdx24h = 0;

    var target6pmKey = targetDateKey ? (targetDateKey + 'T18:00') : null;
    var idx6pm = target6pmKey ? times.indexOf(target6pmKey) : -1;
    var endIdx = (idx6pm !== -1) ? (idx6pm + 1) : Math.min(times.length, targetIdx + 7);
    if (endIdx < targetIdx) endIdx = targetIdx;

    var hourlyTimes = times.slice(lookbackStartIdx, endIdx);
    var hourlyPrecip = hourlyData.precipitation.slice(lookbackStartIdx, endIdx);
    var hourlyTemps = hourlyData.temperature_2m.slice(lookbackStartIdx, endIdx);
    var hourlyCodes = hourlyData.weathercode.slice(lookbackStartIdx, endIdx);

    var totalRain24h = 0;
    var totalPreGame5DayRain = 0;
    var gameHoursRain = 0;
    var eventHoursRain = 0;
    var firstEventRainOffset = -1;
    var firstEventRainTime = null;
    var effectiveMoisture = 0;
    var lastPreGameRainIdx = -1;
    var maxHourlyRain = 0;
    var maxSurfaceWater = 0;
    var runningSurface = 0;
    var runningDeepSoak = 0;
    var cumulativePreGameRain = 0;
    var hourlyDecay = Math.exp(-1 / W.HEURISTIC_CONFIG.DRAINAGE_DECAY_HOURS);
    var deepSoakDecay = Math.exp(-1 / W.HEURISTIC_CONFIG.DEEP_SOAK_DECAY_HOURS);
    var deepTrigger = W.HEURISTIC_CONFIG.DEEP_SOAK_TRIGGER_INCHES;
    var deepWeight = W.HEURISTIC_CONFIG.DEEP_SOAK_RETENTION_WEIGHT;
    var hourlyBreakdown = [];
    var hourly5DayBreakdown = [];

    var preGameCount = Math.max(0, targetIdx - lookbackStartIdx);
    var count = hourlyPrecip.length;

    for (var i = 0; i < count; i++) {
      var r = hourlyPrecip[i] || 0;
      var actualIdx = lookbackStartIdx + i;
      var isGameTime = (actualIdx >= targetIdx);
      var isIn24hWindow = (actualIdx >= startIdx24h);

      runningSurface = (runningSurface * hourlyDecay) + r;
      runningDeepSoak = runningDeepSoak * deepSoakDecay;

      if (!isGameTime) {
        var prevCum = cumulativePreGameRain;
        cumulativePreGameRain += r;
        var deepExcess = Math.max(0, cumulativePreGameRain - deepTrigger) - Math.max(0, prevCum - deepTrigger);
        if (deepExcess > 0) {
          runningDeepSoak += (deepExcess * deepWeight);
        }
      }

      var runningSurfaceWater = runningSurface + runningDeepSoak;
      if (isIn24hWindow && runningSurfaceWater > maxSurfaceWater) {
        maxSurfaceWater = runningSurfaceWater;
      }

      if (!isGameTime) {
        totalPreGame5DayRain += r;
        if (isIn24hWindow) {
          totalRain24h += r;
          if (r > maxHourlyRain) maxHourlyRain = r;
        }

        var hoursBeforeGame = preGameCount - i;
        var retentionFactor = Math.exp(-hoursBeforeGame / W.HEURISTIC_CONFIG.DRAINAGE_DECAY_HOURS);
        effectiveMoisture += (r * retentionFactor);
        if (deepExcess > 0) {
          effectiveMoisture += (deepExcess * deepWeight * Math.exp(-hoursBeforeGame / W.HEURISTIC_CONFIG.DEEP_SOAK_DECAY_HOURS));
        }

        if (r >= 0.008) {
          lastPreGameRainIdx = i;
        }

        var preItem = {
          time: hourlyTimes[i],
          rain: r,
          surfaceWater: runningSurfaceWater,
          surfaceWaterFormatted: runningSurfaceWater.toFixed(2) + '"',
          hoursBefore: hoursBeforeGame,
          retention: retentionFactor,
          temp: Math.round(hourlyTemps[i]),
          code: hourlyCodes[i],
          isGameTime: false
        };
        hourly5DayBreakdown.push(preItem);
        if (isIn24hWindow) {
          hourlyBreakdown.push(preItem);
        }
      } else {
        // Game-time hours (12:00 PM through 6:00 PM); scheduled pickup routine is 12:00 PM - 4:00 PM (offsets 0..3)
        var eventOffset = actualIdx - targetIdx;
        gameHoursRain += r;
        if (eventOffset >= 0 && eventOffset <= 3) {
          eventHoursRain += r;
          if (firstEventRainOffset === -1 && (r >= 0.02 || eventHoursRain >= 0.03)) {
            firstEventRainOffset = eventOffset;
            firstEventRainTime = hourlyTimes[i];
          }
        }
        if (r > maxHourlyRain) maxHourlyRain = r;

        var gameItem = {
          time: hourlyTimes[i],
          rain: r,
          surfaceWater: runningSurfaceWater,
          surfaceWaterFormatted: runningSurfaceWater.toFixed(2) + '"',
          hoursBefore: 0,
          retention: 1,
          temp: Math.round(hourlyTemps[i]),
          code: hourlyCodes[i],
          isGameTime: true
        };
        hourly5DayBreakdown.push(gameItem);
        hourlyBreakdown.push(gameItem);
      }
    }

    // Extend 5-day plot series through 11:00 PM on game day so both 1-hour lines span all 5 calendar days edge-to-edge
    var target11pmKey = targetDateKey ? (targetDateKey + 'T23:00') : null;
    var idx11pm = target11pmKey ? times.indexOf(target11pmKey) : -1;
    var endIdx5d = (idx11pm !== -1) ? (idx11pm + 1) : Math.min(times.length, endIdx + 5);
    for (var postIdx = endIdx; postIdx < endIdx5d; postIdx++) {
      var rPost = (hourlyData.precipitation && hourlyData.precipitation[postIdx]) || 0;
      runningSurface = (runningSurface * hourlyDecay) + rPost;
      runningDeepSoak = runningDeepSoak * deepSoakDecay;
      var postSurfaceWater = runningSurface + runningDeepSoak;
      hourly5DayBreakdown.push({
        time: times[postIdx],
        rain: rPost,
        surfaceWater: postSurfaceWater,
        surfaceWaterFormatted: postSurfaceWater.toFixed(2) + '"',
        hoursBefore: 0,
        retention: 1,
        temp: hourlyData.temperature_2m ? Math.round(hourlyData.temperature_2m[postIdx]) : null,
        code: hourlyData.weathercode ? hourlyData.weathercode[postIdx] : 0,
        isGameTime: false
      });
    }

    // Determine how long ago rain stopped prior to 12:00 PM warmups across the 5-day lookback
    var hoursSinceRain = preGameCount > 0 ? preGameCount : W.HEURISTIC_CONFIG.LOOKBACK_HOURS;
    var rainDryingNote = 'No measurable rain in previous 5 days';
    if (lastPreGameRainIdx !== -1) {
      hoursSinceRain = preGameCount - (lastPreGameRainIdx + 1);
      if (hoursSinceRain === 0) {
        rainDryingNote = 'Rain active right up to 12:00 PM warmups';
      } else if (hoursSinceRain >= 24) {
        var daysAgo = Math.round((hoursSinceRain / 24) * 10) / 10;
        rainDryingNote = 'Rain ended ' + hoursSinceRain + ' hours (~' + daysAgo + 'd) before warmups (' + totalPreGame5DayRain.toFixed(2) + '" in 5d)';
      } else {
        rainDryingNote = 'Rain ended ' + hoursSinceRain + ' hour' + (hoursSinceRain === 1 ? '' : 's') + ' before warmups';
      }
    }

    // Risk classification according to effective surface accumulation
    var status = 'good';
    var statusLabel = 'Field Playable (Dry & Firm)';
    var badgeClass = 'badge-green';
    var statusColor = '#003831';
    var statusBg = '#e6f0ed';
    var statusBorder = '#b8d7cf';
    var statusIcon = '⚾';
    var prognosis = 'No standing puddles. Infield dirt is dry and firm for 12:00 PM warmups, 12:30 PM batting practice, and the 1:30 PM game.';
    var recommendation = 'Play ball! Enjoy a great afternoon on the diamond.';

    if (effectiveMoisture >= W.HEURISTIC_CONFIG.THRESHOLDS.ALERT_MAX || (hoursSinceRain < 2 && totalRain24h >= 0.20)) {
      status = 'rainout_risk';
      statusLabel = 'High Rainout Likelihood (Waterlogged)';
      badgeClass = 'badge-rainout';
      statusColor = '#dc2626';
      statusBg = '#fee2e2';
      statusBorder = '#fca5a5';
      statusIcon = '🌧️';
      prognosis = 'Heavy surface accumulation with insufficient time to drain. Infield is waterlogged with standing puddles on baselines and swampy turf.';
      recommendation = 'Organizers should evaluate calling a rainout and broadcasting an emergency update.';
    } else if (effectiveMoisture >= W.HEURISTIC_CONFIG.THRESHOLDS.DAMP_MAX || (hoursSinceRain < 3 && totalRain24h >= 0.12)) {
      status = 'alert';
      statusLabel = 'Puddle Alert (Drying / Raking Needed)';
      badgeClass = 'badge-orange';
      statusColor = '#FD5A1E';
      statusBg = '#fff2ed';
      statusBorder = '#fed3c4';
      statusIcon = '⚠️';
      prognosis = 'Recent rain has saturated the dirt. Standing water expected in low spots, around home plate, and in batter\'s boxes.';
      recommendation = 'Field check recommended by 10:30 AM. Bring rakes or brooms to push puddles off the dirt so it dries in the sun.';
    } else if (effectiveMoisture >= W.HEURISTIC_CONFIG.THRESHOLDS.DRY_MAX || totalRain24h >= 0.35) {
      status = 'moderate';
      statusLabel = 'Damp Infield (Playable with Care)';
      badgeClass = 'badge-blue';
      statusColor = '#0284c7';
      statusBg = '#e0f2fe';
      statusBorder = '#bae6fd';
      statusIcon = '🌦️';
      prognosis = 'Fallen rain has had sufficient time to drain and absorb. Infield dirt is soft and grass is damp; ground balls may skip.';
      recommendation = 'Playable! Molded rubber cleats recommended for traction; keep gear off the damp grass.';
    }

    // Active rain during event hours (12:00 PM - 4:00 PM) and late afternoon (4:00 PM - 6:00 PM)
    var preGameStatus = status;
    var lateAfternoonRain = Math.max(0, gameHoursRain - eventHoursRain);
    var formatRainStartLabel = function(timeStr, fallbackOffset) {
      if (timeStr && timeStr.indexOf('T') !== -1) {
        var hNum = parseInt(timeStr.split('T')[1].split(':')[0], 10);
        if (!isNaN(hNum)) {
          var h12 = hNum % 12;
          if (h12 === 0) h12 = 12;
          return h12 + ' ' + (hNum >= 12 ? 'PM' : 'AM');
        }
      }
      var estHour = 12 + (fallbackOffset || 0);
      var est12 = estHour % 12;
      if (est12 === 0) est12 = 12;
      return est12 + ' ' + (estHour >= 12 ? 'PM' : 'AM');
    };

    var rainStartLabel = (firstEventRainOffset !== -1) ? formatRainStartLabel(firstEventRainTime, firstEventRainOffset) : '';
    var hasHeavyEventRain = (eventHoursRain >= 0.10 || (eventHoursRain >= 0.04 && gameHoursRain >= 0.10));

    if (hasHeavyEventRain) {
      if (preGameStatus !== 'rainout_risk' && firstEventRainOffset >= 2) {
        status = 'alert';
        statusLabel = 'Cut Short by ' + rainStartLabel + ' Rain';
        badgeClass = 'badge-orange';
        statusColor = '#FD5A1E';
        statusBg = '#fff2ed';
        statusBorder = '#fed3c4';
        statusIcon = '🌦️';
        prognosis = 'Dry early (12 PM – ' + rainStartLabel + '), then ' + eventHoursRain.toFixed(2) + '" of rain forecast during afternoon play. Event likely cut short after ' + rainStartLabel + '.';
        recommendation = 'Start on time at 12:00 PM to play before rain arrives around ' + rainStartLabel + '.';
      } else {
        status = 'rainout_risk';
        statusLabel = 'Rainout Expected (Game-Time Rain)';
        badgeClass = 'badge-rainout';
        statusColor = '#dc2626';
        statusBg = '#fee2e2';
        statusBorder = '#fca5a5';
        statusIcon = '🌧️';
        prognosis = 'Rain forecast during the game window (' + eventHoursRain.toFixed(2) + '" between 12 PM – 4 PM). High likelihood of rainout.';
        recommendation = 'Organizers should monitor radar and broadcast an emergency update if showers persist.';
      }
    } else if (eventHoursRain >= 0.03 && status === 'good') {
      status = 'alert';
      statusLabel = (firstEventRainOffset >= 2 && rainStartLabel)
        ? ('Showers After ' + rainStartLabel)
        : 'Scattered Showers During Game';
      badgeClass = 'badge-orange';
      statusColor = '#FD5A1E';
      statusBg = '#fff2ed';
      statusBorder = '#fed3c4';
      statusIcon = '🌦️';
      prognosis += (firstEventRainOffset >= 2 && rainStartLabel)
        ? (' Light showers forecast starting around ' + rainStartLabel + ' (' + eventHoursRain.toFixed(2) + '" between 12 PM – 4 PM).')
        : (' Scattered showers forecast during afternoon play (' + eventHoursRain.toFixed(2) + '" between 12 PM – 4 PM).');
      recommendation = 'Bring light rain gear or jackets for the bench. Game may experience brief delays.';
    } else if (lateAfternoonRain >= 0.10) {
      prognosis += ' Rain (' + lateAfternoonRain.toFixed(2) + '") arrives after 4:00 PM wrap-up.';
    }

    var sunlight = calculateSunlightForecast(hourlyData, targetIdx, dailyData, targetDateKey);

    return {
      available: true,
      targetHourKey: targetHourKey,
      temperature: gameTemp,
      weatherCode: gameCode,
      emoji: gameWeather.emoji,
      condition: gameWeather.condition,
      isRain: gameWeather.isRain,
      sunlight: sunlight,
      totalRain24h: totalRain24h,
      totalRain24hFormatted: totalRain24h.toFixed(2) + '"',
      eventHoursRain: Math.round(eventHoursRain * 100) / 100,
      eventHoursRainFormatted: (Math.round(eventHoursRain * 100) / 100).toFixed(2) + '"',
      rainStartLabel: rainStartLabel || null,
      gameHoursRain: Math.round(gameHoursRain * 100) / 100,
      gameHoursRainFormatted: (Math.round(gameHoursRain * 100) / 100).toFixed(2) + '"',
      rainfall5Day: total5DayRain,
      rainfall5DayFormatted: total5DayRain.toFixed(2) + '"',
      total5DayRain: total5DayRain,
      total5DayRainFormatted: total5DayRain.toFixed(2) + '"',
      todayForecast: todayForecast,
      todayRain: todayForecast ? todayForecast.rain : 0,
      todayRainFormatted: todayForecast ? todayForecast.rainFormatted : '0.00"',
      dailyForecast: dailyForecast,
      effectiveMoisture: effectiveMoisture,
      effectiveMoistureFormatted: effectiveMoisture.toFixed(2) + '"',
      hoursSinceRain: hoursSinceRain,
      rainDryingNote: rainDryingNote,
      maxHourlyRain: maxHourlyRain,
      maxSurfaceWater: maxSurfaceWater,
      status: status,
      statusLabel: statusLabel,
      badgeClass: badgeClass,
      statusColor: statusColor,
      statusBg: statusBg,
      statusBorder: statusBorder,
      statusIcon: statusIcon,
      prognosis: prognosis,
      recommendation: recommendation,
      lookbackHours: W.HEURISTIC_CONFIG.LOOKBACK_HOURS,
      hourlyBreakdown: hourlyBreakdown,
      hourly5DayBreakdown: hourly5DayBreakdown
    };
  }

  /**
   * Main entry point to get forecast for a specific game event
   */

  W.degreesToCompass = degreesToCompass;
  W.formatLocalClockTime = formatLocalClockTime;
  W.calculateSunlightForecast = calculateSunlightForecast;
  W.calculateFieldDrainage = calculateFieldDrainage;
})(typeof window !== 'undefined' ? window : globalThis);
