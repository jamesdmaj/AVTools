/* AVTOOLS timecode engine
   Shared by the home page converter and timecode.html so both always agree.
   Supports SMPTE drop-frame for 29.97 and 59.94. */
(function (root) {
  "use strict";

  // num/den is the true rate; base is the timecode counting base (frames per TC second).
  var RATES = [
    { id: "23.976", label: "23.976 fps", num: 24000, den: 1001, base: 24, drop: 0 },
    { id: "24", label: "24 fps", num: 24, den: 1, base: 24, drop: 0 },
    { id: "25", label: "25 fps", num: 25, den: 1, base: 25, drop: 0 },
    { id: "29.97df", label: "29.97 fps DF", num: 30000, den: 1001, base: 30, drop: 2 },
    { id: "29.97", label: "29.97 fps NDF", num: 30000, den: 1001, base: 30, drop: 0 },
    { id: "30", label: "30 fps", num: 30, den: 1, base: 30, drop: 0 },
    { id: "48", label: "48 fps", num: 48, den: 1, base: 48, drop: 0 },
    { id: "50", label: "50 fps", num: 50, den: 1, base: 50, drop: 0 },
    { id: "59.94df", label: "59.94 fps DF", num: 60000, den: 1001, base: 60, drop: 4 },
    { id: "59.94", label: "59.94 fps NDF", num: 60000, den: 1001, base: 60, drop: 0 },
    { id: "60", label: "60 fps", num: 60, den: 1, base: 60, drop: 0 }
  ];

  var MAX_HOURS = 99;

  function getRate(id) {
    for (var i = 0; i < RATES.length; i++) if (RATES[i].id === id) return RATES[i];
    return RATES[2];
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  // Frame count -> timecode string. Negative counts get a leading minus.
  function framesToTC(frames, rate) {
    var neg = frames < 0;
    var f = Math.abs(Math.round(frames));
    var b = rate.base, d = rate.drop;
    if (d) {
      var per10 = b * 600 - d * 9;
      var perMin = b * 60 - d;
      var tens = Math.floor(f / per10);
      var rem = f % per10;
      f += d * 9 * tens + (rem > d ? d * Math.floor((rem - d) / perMin) : 0);
    }
    var ff = f % b;
    var totalSec = Math.floor(f / b);
    var ss = totalSec % 60;
    var mm = Math.floor(totalSec / 60) % 60;
    var hh = Math.floor(totalSec / 3600);
    return (neg ? "-" : "") + pad(hh) + ":" + pad(mm) + ":" + pad(ss) + (d ? ";" : ":") + pad(ff);
  }

  // Timecode string -> { ok, frames } or { ok:false, error }.
  // Accepts 01:23:45:12, 01:23:45;12, 01.23.45.12, spaces, or bare digits like 1234512.
  function parseTC(str, rate) {
    var s = String(str == null ? "" : str).trim();
    if (!s) return { ok: false, error: "Enter a timecode" };
    var neg = false;
    if (s.charAt(0) === "-") { neg = true; s = s.slice(1).trim(); }
    var parts;
    if (/^\d+$/.test(s)) {
      if (s.length > 8) return { ok: false, error: "Too many digits" };
      s = ("00000000" + s).slice(-8);
      parts = [s.slice(0, 2), s.slice(2, 4), s.slice(4, 6), s.slice(6, 8)];
    } else {
      parts = s.split(/[:;.,\s]+/).filter(function (p) { return p !== ""; });
      if (parts.length < 1 || parts.length > 4) return { ok: false, error: "Use HH:MM:SS:FF" };
      for (var i = 0; i < parts.length; i++) if (!/^\d+$/.test(parts[i])) return { ok: false, error: "Use numbers only" };
      while (parts.length < 4) parts.unshift("0");
    }
    var hh = +parts[0], mm = +parts[1], ss = +parts[2], ff = +parts[3];
    var b = rate.base, d = rate.drop;
    if (hh > MAX_HOURS) return { ok: false, error: "Hours must be " + MAX_HOURS + " or less" };
    if (mm > 59) return { ok: false, error: "Minutes must be 0 to 59" };
    if (ss > 59) return { ok: false, error: "Seconds must be 0 to 59" };
    if (ff >= b) return { ok: false, error: "Frames must be 0 to " + (b - 1) + " at this rate" };
    if (d && ss === 0 && ff < d && mm % 10 !== 0) {
      return { ok: false, error: "Drop-frame skips frames 00" + (d === 4 ? " to 03" : " and 01") + " at the start of this minute" };
    }
    var totalMin = hh * 60 + mm;
    var frames = ((hh * 3600) + (mm * 60) + ss) * b + ff;
    if (d) frames -= d * (totalMin - Math.floor(totalMin / 10));
    return { ok: true, frames: neg ? -frames : frames };
  }

  // Real elapsed seconds for a frame count at the true rate.
  function framesToSeconds(frames, rate) { return frames * rate.den / rate.num; }
  function secondsToFrames(seconds, rate) { return Math.round(seconds * rate.num / rate.den); }

  // Parse a frames field (allows commas/spaces).
  function parseFrames(str) {
    var s = String(str == null ? "" : str).replace(/[,\s_]/g, "");
    if (!/^-?\d+$/.test(s)) return { ok: false, error: "Whole frames only" };
    return { ok: true, frames: parseInt(s, 10) };
  }

  function parseSeconds(str) {
    var s = String(str == null ? "" : str).replace(/[,\s_]/g, "");
    if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return { ok: false, error: "Enter a number of seconds" };
    return { ok: true, seconds: parseFloat(s) };
  }

  function maxFrames(rate) {
    return parseTC(MAX_HOURS + ":59:59:" + (rate.base - 1), rate).frames;
  }

  function fmtInt(n) { return Math.round(n).toLocaleString("en-US"); }
  function fmtSec(n, dp) {
    return n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
  }

  // Wall-clock time HH:MM:SS.mmm for a number of seconds.
  function fmtClock(seconds) {
    var neg = seconds < 0;
    var ms = Math.round(Math.abs(seconds) * 1000);
    var h = Math.floor(ms / 3600000); ms -= h * 3600000;
    var m = Math.floor(ms / 60000); ms -= m * 60000;
    var s = Math.floor(ms / 1000); ms -= s * 1000;
    return (neg ? "-" : "") + pad(h) + ":" + pad(m) + ":" + pad(s) + "." + ("00" + ms).slice(-3);
  }

  function fillRateSelect(select, selectedId) {
    select.textContent = "";
    RATES.forEach(function (r) {
      var o = document.createElement("option");
      o.value = r.id; o.textContent = r.label;
      if (r.id === selectedId) o.selected = true;
      select.appendChild(o);
    });
  }

  var api = {
    RATES: RATES, MAX_HOURS: MAX_HOURS, getRate: getRate,
    framesToTC: framesToTC, parseTC: parseTC,
    framesToSeconds: framesToSeconds, secondsToFrames: secondsToFrames,
    parseFrames: parseFrames, parseSeconds: parseSeconds, maxFrames: maxFrames,
    fmtInt: fmtInt, fmtSec: fmtSec, fmtClock: fmtClock, fillRateSelect: fillRateSelect
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.AVTimecode = api;
})(typeof window !== "undefined" ? window : globalThis);
