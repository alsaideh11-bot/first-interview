"use strict";
{
  const SECONDS = 60;
  const TRACKS = [
    { value: "ثقة", label: "أسئلة الثقة" },
    { value: "محاسبة", label: "أسئلة المحاسبة" },
    { value: "الكل", label: "الكل" }
  ];
  const FEAR_MAX = 5;
  // إذا الرابط فاضي بالإعدادات والموقع على GitHub Pages، بنعرفه لحالنا
  const SITE_URL = CONFIG.siteUrl ||
    (location.hostname.endsWith(".github.io") ? location.origin + location.pathname.replace(/index\.html$/, "") : "");
  const STEPS = ["flip", "turn"];
  const CANDIDATES = ["المرشح الأول", "المرشح الثاني", "المرشح الثالث"];

  const $ = id => document.getElementById(id);
  const screenEl = $("screen");

  // ---------- الحالة: كلها بالذاكرة، وما بنحفظ ولا بنبعت اشي ----------
  let state;
  function reset() {
    state = {
      screen: "start",
      before: null,
      after: null,
      track: "الكل",
      order: [],        // أسئلة هالجولة بالترتيب
      index: 0,         // وين وصلنا بالجولة
      review: null,     // سؤال رجعناله من شاشة النهاية
      shuffled: {},     // ترتيب الأجوبة لكل سؤال
      picked: {},       // الجواب اللي انختار لكل سؤال
      done: new Set(),  // الأسئلة اللي تدرب عليها، كل سؤال مرة وحدة
      retried: new Set() // الأسئلة اللي رجعلها من شاشة النهاية
    };
  }

  // كل شاشة بنفتحها بتنضاف على history المتصفح، فزر الرجوع تبع الموبايل
  // بيرجع شاشة وحدة بدل ما يطلع من الموقع. زر "رجوع" تبعنا بمشي على نفس الطريق.
  const newSession = () => Date.now() + "-" + Math.random();
  let session = newSession();
  let trail = [], depth = 0, goingBack = 0;
  function remember(replace) {
    const { screen, order, index, review } = state;
    if (!replace) depth++;
    trail.length = depth;
    trail[depth] = { screen, order, index, review };
    try { history[replace ? "replaceState" : "pushState"]({ session, depth }, ""); } catch { /* الرجوع بضل شغال من trail */ }
  }
  function restore(to) {
    clearTimeout(goingBack);
    goingBack = 0;
    depth = Math.min(Math.max(to, 0), trail.length - 1);
    Object.assign(state, trail[depth]);
    show();
  }
  addEventListener("popstate", e => restore(e.state?.session === session ? e.state.depth : 0));
  function travel(steps) {
    if (goingBack || !steps) return;
    const to = depth - steps;
    goingBack = setTimeout(() => restore(to), 500); // احتياط إذا المتصفح ما رد
    try { history.go(-steps); } catch { restore(to); }
  }

  const current = () => state.review || state.order[state.index];

  // ---------- أدوات صغيرة ----------
  // بنحط المصطلحات الإنجليزية جوا <bdi> عشان تطلع بمكانها الصح بالجملة العربية
  const LATIN = /[A-Za-z][A-Za-z0-9&'’\/-]*(?: [A-Za-z][A-Za-z0-9&'’\/-]*)*/g;
  function rich(text) {
    // "بـ 450" و"الـ PO" و"و Prepaid" ما بنقسموا على سطرين
    text = text.replace(/ـ /g, "ـ\u00a0").replace(/ و /g, " و\u00a0");
    const out = document.createDocumentFragment();
    let last = 0;
    for (const m of text.matchAll(LATIN)) {
      out.append(text.slice(last, m.index));
      const bdi = document.createElement("bdi");
      bdi.lang = "en";
      bdi.textContent = m[0];
      out.append(bdi);
      last = m.index + m[0].length;
    }
    out.append(text.slice(last));
    return out;
  }

  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (key === "class") node.className = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (key in node) node[key] = value;
      else node.setAttribute(key, value);
    }
    for (const child of children.flat()) {
      if (child == null) continue;
      node.append(typeof child === "string" ? rich(child) : child);
    }
    return node;
  }

  const button = (label, onclick, cls = "primary") =>
    el("button", { type: "button", class: cls, onclick }, label);

  function shuffle(list) {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function countQuestions(n) {
    if (n === 0) return "ولا سؤال";
    if (n === 1) return "سؤال واحد";
    if (n === 2) return "سؤالين";
    return n <= 10 ? `${n} أسئلة` : `${n} سؤال`;
  }

  // سؤال من 1 لـ 5
  function fearScale(name, title, value, onpick) {
    return el("fieldset", { class: "scale" },
      el("legend", {}, title),
      el("div", { class: "scale-row" }, Array.from({ length: FEAR_MAX }, (_, i) => i + 1).map(n =>
        el("label", {},
          el("input", {
            type: "radio", name, id: `${name}-${n}`, value: String(n),
            checked: value === n, onchange: () => { sound.tap(); onpick(n); }
          }),
          el("span", {}, String(n))))),
      el("div", { class: "scale-ends", "aria-hidden": "true" },
        el("span", {}, "1: ما بتخوفني"), el("span", {}, "5: بتخوفني كثير")));
  }

  // ---------- الصوت ----------
  // كل الأصوات بتنعمل على الجهاز (Web Audio)، بدون ملفات صوت.
  // هادية عن قصد، ونفس الصوت لأي جواب، عشان ما يحس حدا إنه انحكم عليه.
  const sound = (() => {
    const Context = window.AudioContext || window.webkitAudioContext;
    const KEY = "first-interview-muted"; // بنحفظ بس إذا الصوت مكتوم، وعلى الجهاز
    const VOLUME = 0.7;
    let ctx = null, master, noise, walkBus = null, muted = false;
    try { muted = localStorage.getItem(KEY) === "1"; } catch { /* التخزين مقفل */ }

    // المتصفح ما بسمح بالصوت إلا بعد أول ضغطة، فبنجهزه وقتها
    function ready() {
      if (muted || !Context) return false;
      try {
        if (!ctx) {
          ctx = new Context();
          master = ctx.createGain();
          master.gain.value = VOLUME;
          master.connect(ctx.destination);
          noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
          const data = noise.getChannelData(0);
          for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        }
        if (ctx.state !== "running") ctx.resume()?.catch?.(() => {});
        return true;
      } catch { return false; }
    }

    // نغمة بتنزل من from لـ to وبتخفت
    function tone(at, length, volume, from, to = from, type = "sine", bus = master) {
      const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(from, t);
      o.frequency.exponentialRampToValueAtTime(to, t + length);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(volume, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + length);
      o.connect(g).connect(bus);
      o.start(t);
      o.stop(t + length + 0.02);
    }

    // هوا أو ورق: ضجة مفلترة. peak = وين بتوصل أعلى صوت (0 لـ 1)
    function air(at, length, volume, from, to, peak = 0.1, bus = master) {
      const t = ctx.currentTime + at, n = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      n.buffer = noise;
      f.type = "bandpass";
      f.Q.value = 0.8;
      f.frequency.setValueAtTime(from, t);
      f.frequency.exponentialRampToValueAtTime(to, t + length);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(volume, t + length * peak);
      g.gain.exponentialRampToValueAtTime(0.0001, t + length);
      n.connect(f).connect(g).connect(bus);
      n.start(t, Math.random());
      n.stop(t + length + 0.02);
    }

    const bell = (at, note, volume) => {
      tone(at, 1.3, volume, note);
      tone(at, 0.6, volume * 0.25, note * 2);
    };
    const play = make => (...args) => { if (ready()) make(...args); };

    return {
      available: Boolean(Context),
      isMuted: () => muted,
      toggle() {
        muted = !muted;
        try { localStorage.setItem(KEY, muted ? "1" : "0"); } catch { /* التخزين مقفل */ }
        if (master) master.gain.setTargetAtTime(muted ? 0 : VOLUME, ctx.currentTime, 0.02);
        if (!muted) this.tap();
      },
      tap: play(() => tone(0, 0.07, 0.22, 520, 330, "triangle")),
      untap: play(() => tone(0, 0.07, 0.16, 360, 240, "triangle")),
      paper: play(() => { air(0, 0.12, 0.3, 2200, 4200); air(0.08, 0.16, 0.22, 3200, 1800); }),
      timeUp: play(() => { bell(0, 523, 0.3); bell(0.28, 659, 0.26); }),
      end: play(() => { bell(0, 392, 0.2); bell(0.16, 494, 0.18); bell(0.32, 587, 0.18); }),
      // خطوات حوالين الطاولة على إيقاع الحركة، بعدها قعدة على الكرسي
      walk: play(ms => {
        const s = ms / 1000, t = ctx.currentTime;
        walkBus?.gain.setTargetAtTime(0, t, 0.02);
        const bus = walkBus = ctx.createGain();
        bus.connect(master);
        air(s * 0.25, s * 0.6, 0.16, 350, 1100, 0.5, bus);
        [0.13, 0.325, 0.41, 0.495, 0.62].forEach((at, i) => {
          tone(s * at, 0.08, 0.2, i % 2 ? 330 : 380, 190, "triangle", bus);
          air(s * at, 0.04, 0.12, 900, 600, 0.1, bus);
        });
        tone(s * 0.82, 0.18, 0.4, 290, 140, "triangle", bus);
        air(s * 0.82, 0.14, 0.2, 700, 350, 0.1, bus);
      }),
      sit: play(() => tone(0, 0.18, 0.4, 290, 140, "triangle"))
    };
  })();

  function paintSound() {
    const b = $("sound");
    b.hidden = !sound.available;
    b.setAttribute("aria-label", sound.isMuted() ? "تشغيل الصوت" : "كتم الصوت");
    b.classList.toggle("muted", sound.isMuted());
  }

  // ---------- العداد ----------
  const timer = { id: null, left: SECONDS, endsAt: 0, paint: null };
  function pauseTimer() {
    if (timer.id === null) return;
    clearInterval(timer.id);
    timer.id = null;
    timer.left = Math.max(0, (timer.endsAt - Date.now()) / 1000);
    timer.paint?.();
  }
  function startTimer() {
    if (timer.id !== null || timer.left <= 0) return;
    timer.endsAt = Date.now() + timer.left * 1000;
    timer.id = setInterval(() => {
      timer.left = Math.max(0, (timer.endsAt - Date.now()) / 1000);
      if (timer.left <= 0) { pauseTimer(); sound.timeUp(); }
      else timer.paint?.();
    }, 200);
    timer.paint?.();
  }
  function resetTimer() {
    pauseTimer();
    timer.left = SECONDS;
    timer.paint?.();
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) pauseTimer(); });

  // ---------- المشهد: طاولة وكرسيين ----------
  // نفس الأشكال بنرسمها مرتين: SVG فوق الصفحة، و canvas ببطاقة النتيجة.
  const dot = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
  const box = (x, y, w, h, r) =>
    `M${x + r} ${y}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - 2 * r}q0 ${r} ${-r} ${r}h${2 * r - w}q${-r} 0 ${-r} ${-r}v${2 * r - h}q0 ${-r} ${r} ${-r}Z`;

  const SHAPES = {
    floor: [["M18 186a162 11 0 1 0 324 0a162 11 0 1 0 -324 0Z", "rug"]],
    lamp: [
      ["M160 52L200 52L272 186L88 186Z", "glow"],
      ["M179 -40h2v72h-2Z", "shade"],
      [dot(180, 53, 6), "bulb"],
      ["M154 54Q157 30 180 28Q203 30 206 54Z", "shade"]
    ],
    chairs: [
      // كرسي اللي بعمل المقابلة
      ["M45 139Q36 100 42 64Q44 53 53 54Q62 55 61 67Q56 104 61 139Z", "seatA"],
      [box(48, 137, 58, 11, 5), "seatA"],
      [box(74, 148, 6, 24, 1), "metal"],
      ["M48 179Q77 162 106 179L106 183Q77 170 48 183Z", "metal"],
      [dot(51, 183, 4), "metal"], [dot(77, 183, 4), "metal"], [dot(103, 183, 4), "metal"],
      // كرسي المرشح
      ["M300 141h9L321 82Q322 75 316 75Q310 75 309 81Z", "seatB"],
      [box(258, 138, 52, 8, 3), "seatB"],
      ["M263 146h7L266 187h-6Z", "seatB"],
      ["M299 146h7L313 187h-6Z", "seatB"],
      [box(264, 164, 42, 4, 1), "seatB"]
    ],
    table: [
      ["M124 118h10L129 187h-7Z", "woodDark"],
      ["M226 118h10L238 187h-7Z", "woodDark"],
      [box(121, 114, 118, 9, 2), "woodDark"],
      [box(108, 107, 144, 10, 5), "wood"],
      // أوراق وقلم من جهة، وكاسة مي من الجهة الثانية
      ["M120 107L125 102H157L152 107Z", "paper"],
      ["M126 103L131 98H161L156 103Z", "paper"],
      ["M164 105L178 100L179 102L165 107Z", "seatA"],
      ["M214 85H230L228 107H216Z", "glass"],
      ["M215 93H229L228 107H216Z", "water"]
    ]
  };
  // الشخص: نقطة الصفر هي مكان القعدة
  const PERSON = ["M-21 0C-21 -35 -13 -49 0 -49C13 -49 21 -35 21 0Z", dot(0, -63, 15)];
  const SEAT_X = { candidate: 283, interviewer: 79 };
  const SEAT_Y = 138;

  const svg = (tag, attrs, ...children) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    node.append(...children);
    return node;
  };
  const sceneEl = $("scene");
  const drawn = list => list.map(([d, c]) => svg("path", { d, class: `c-${c}` }));
  const lampEl = svg("g", {}, ...drawn(SHAPES.lamp));
  const other = svg("g", { class: "c-other" }, ...PERSON.map(d => svg("path", { d })));
  const you = svg("g", { class: "c-you" }, ...PERSON.map(d => svg("path", { d })));
  const tagText = svg("text", { x: 0, y: -98, "text-anchor": "middle" }, "إنت");
  const tag = svg("g", { class: "you-tag" },
    svg("path", { d: `${box(-25, -117, 50, 27, 13)}M-5 -91h10l-5 7Z`, class: "c-you" }), tagText);
  sceneEl.append(...drawn(SHAPES.floor), lampEl, other, ...drawn(SHAPES.chairs), ...drawn(SHAPES.table), you, tag);

  // turn: 0 = إنت على كرسي المرشح، 1 = إنت على كرسي اللي بعمل المقابلة
  function pose(turn, squash = 0, swing = 0) {
    const angle = Math.PI * turn, side = Math.cos(angle), out = Math.sin(angle);
    const middle = (SEAT_X.candidate + SEAT_X.interviewer) / 2, reach = (SEAT_X.candidate - SEAT_X.interviewer) / 2;
    const step = out * 3 * Math.abs(Math.sin(angle * 4));
    const x = middle + reach * side, y = SEAT_Y + 50 * out - step, scale = 1 + 0.22 * out;
    you.setAttribute("transform", `translate(${x} ${y}) scale(${scale * (1 + squash / 2)} ${scale * (1 - squash)})`);
    tag.setAttribute("transform", `translate(${x} ${y - 79 * (scale * (1 - squash) - 1)})`);
    other.setAttribute("transform",
      `translate(${middle - reach * side} ${SEAT_Y + 26 * out - step}) scale(${(1 - 0.1 * out) * (1 + squash / 2)} ${(1 - 0.1 * out) * (1 - squash)})`);
    lampEl.setAttribute("transform", `rotate(${swing} 180 -40)`);
  }

  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let seat = "candidate", flips = 0, frame = 0;
  pose(0);

  // قلب الطاولة: كل واحد بقوم من كرسيه وبلف حوالين الطاولة للكرسي الثاني،
  // ولون الجهة الجديدة بنتشر من الكرسي اللي رحت عليه.
  function sitAt(next) {
    if (seat === next) return false;
    const body = document.body, flood = $("flood"), fill = flood.firstElementChild;
    const goal = next === "interviewer" ? 1 : 0;
    const before = getComputedStyle(body).backgroundColor;
    seat = next;
    body.dataset.seat = next;
    cancelAnimationFrame(frame);
    sceneEl.setAttribute("aria-label", next === "interviewer"
      ? "طاولة وكرسيين، وإنت على كرسي اللي بعمل المقابلة" : "طاولة وكرسيين، وإنت على كرسي المرشح");
    if (calm.matches || document.hidden) {
      flood.hidden = true;
      pose(goal);
      sound.sit();
      return false;
    }
    sceneEl.classList.remove("moving");
    void sceneEl.getBoundingClientRect();
    sceneEl.classList.add("moving");
    const time = flips++ < 2 ? 1500 : 1000; // أول مرتين أبطأ عشان تنشاف الحركة
    body.style.setProperty("--flip", time + "ms");
    sound.walk(time);

    flood.style.background = before;
    flood.hidden = false;
    const area = sceneEl.getBoundingClientRect();
    const at = `${area.left + area.width * SEAT_X[next] / 360}px ${area.top + area.height * 0.6}px`;
    fill.getAnimations().forEach(a => a.cancel());
    fill.animate(
      { clipPath: [`circle(0px at ${at})`, `circle(${Math.hypot(innerWidth, innerHeight)}px at ${at})`] },
      { duration: time * 0.7, delay: time * 0.3, easing: "cubic-bezier(.5,0,.3,1)", fill: "both" }
    ).onfinish = () => { flood.hidden = true; };

    const started = performance.now();
    const tick = now => {
      const t = Math.min(1, Math.max(0, (now - started) / time));
      const walk = Math.min(1, t / 0.82), sit = Math.max(0, (t - 0.82) / 0.18);
      const eased = walk < 0.5 ? 4 * walk ** 3 : 1 - (2 - 2 * walk) ** 3 / 2;
      pose(goal ? eased : 1 - eased, 0.12 * Math.sin(Math.PI * sit), (goal ? 1 : -1) * 3 * Math.sin(t * 9) * (1 - t));
      if (t < 1) frame = requestAnimationFrame(tick);
      else pose(goal);
    };
    frame = requestAnimationFrame(tick);
    return true;
  }

  // ---------- التنقل ----------
  function show() {
    timer.paint = null;
    resetTimer();
    render();
  }

  function go(screen) {
    state.screen = screen;
    remember();
    show();
  }

  function begin() {
    state.order = QUESTIONS.filter(q => state.track === "الكل" || q.track === state.track);
    state.index = 0;
    // اللي رجع لشاشة البداية وكمل ما بخسر تقدمه. "البدء من جديد" هو اللي بمسح كل اشي.
    go("flip");
  }

  function finish() {
    state.review = null;
    sound.end();
    go("end");
  }

  function nextQuestion() {
    state.done.add(current().id);
    if (state.review) state.retried.add(state.review.id);
    if (state.review || state.index === state.order.length - 1) return finish();
    state.index++;
    go("flip");
  }

  function reviewQuestion(q) {
    state.review = q;
    go("turn");
  }

  function startOver() {
    reset();
    const { screen, order, index, review } = state;
    trail = [{ screen, order, index, review }];
    session = newSession(); // عشان الشاشات القديمة ما ترجع تطلع بزر Forward
    travel(depth);
  }

  // ---------- الشاشات ----------
  const screens = {
    start() {
      const hint = el("p", { class: "hint", role: "alert" });
      return [
        el("h1", {}, "غلط هون، مش هناك."),
        el("p", { class: "lead" }, "بنقعدك أول مكان اللي بعمل المقابلة، وبعدها بنرجعك لكرسيك وبصير الدور عليك."),
        fearScale("before", "قديش بتخوفك المقابلة؟", state.before, n => {
          state.before = n;
          hint.textContent = "";
        }),
        el("fieldset", { class: "tracks" },
          el("legend", {}, "على شو بدك تتدرب؟"),
          TRACKS.map((t, i) => el("label", {},
            el("input", {
              type: "radio", name: "track", id: `track-${i}`, value: t.value,
              checked: state.track === t.value, onchange: () => { sound.tap(); state.track = t.value; }
            }),
            el("span", {}, t.label)))),
        el("div", { class: "actions" },
          button("يلا نبدأ", () => {
            if (state.before) return begin();
            hint.textContent = "قبل ما نبدأ، بدنا رقم من 1 لـ 5 فوق.";
            $("before-1").focus();
          })),
        hint
      ];
    },

    flip() {
      const q = current();
      const order = state.shuffled[q.id] ||= shuffle(q.answers);
      const picked = state.picked[q.id];
      return [
        el("p", { class: "seat" }, "هلأ إنت اللي بتعمل المقابلة."),
        el("h1", {}, q.question),
        ...(picked ? flipResult(q, order, picked) : [
          el("p", {}, "ثلاث مرشحين جاوبوا. مين أقنعك أكثر؟"),
          el("div", { class: "answers" }, order.map((a, i) =>
            el("button", {
              type: "button", class: "answer",
              onclick: () => {
                state.picked[q.id] = a;
                sound.paper();
                render("verdict");
              }
            }, el("b", {}, CANDIDATES[i]), el("span", {}, a.text))))
        ])
      ];
    },

    turn() {
      const q = current();
      const clock = el("p", { class: "clock", role: "timer" });
      const ring = el("div", { class: "ring" }, clock, el("p", { class: "unit" }, "ثانية"));
      const note = el("p", { class: "clock-note", role: "status" });
      const toggle = button("", () => {
        if (timer.id === null) { startTimer(); state.done.add(q.id); sound.tap(); }
        else { pauseTimer(); sound.untap(); }
      }, "secondary");
      const restart = button("من الأول", resetTimer, "secondary");
      const last = state.review || state.index === state.order.length - 1;
      const next = button(last ? "للنهاية" : "السؤال الجاي", nextQuestion);
      timer.paint = () => {
        const left = Math.ceil(timer.left), fresh = timer.left === SECONDS, running = timer.id !== null;
        clock.textContent = String(left);
        ring.style.setProperty("--left", timer.left / SECONDS);
        toggle.textContent = running ? "وقف العداد" : fresh ? "ابدأ العداد" : "كمل العداد";
        toggle.disabled = left === 0;
        restart.disabled = fresh && !running;
        // قبل ما يبدأ، الزر الأبرز هو العداد. بعدها بصير "السؤال الجاي"
        toggle.className = fresh && !running ? "primary" : "secondary";
        next.className = fresh && !running ? "secondary" : "primary";
        const text = left === 0 ? "خلصت الدقيقة. إذا الجواب لسا ما خلص، عادي." : "";
        if (note.textContent !== text) note.textContent = text;
      };
      timer.paint();
      return [
        el("p", { class: "seat" }, "رجعت لكرسيك. نفس السؤال إلك."),
        el("h1", {}, q.question),
        el("section", { class: "steps" },
          el("h2", {}, "خطوات الجواب القوي"),
          el("ol", {}, q.steps.map(s => el("li", {}, el("span", {}, s)))),
          q.note ? el("p", {}, q.note) : null),
        el("p", {}, "جاوب بصوت عالي، حتى لو حسيت حالك غريب."),
        el("div", { class: "timer" }, ring, note,
          el("div", { class: "timer-buttons" }, toggle, restart)),
        el("div", { class: "actions" }, next)
      ];
    },

    end() {
      const result = el("div", { id: "result" });
      const paint = () => result.replaceChildren(...(state.after ? endResult() : []));
      paint();
      return [
        el("h1", {}, "وصلنا للنهاية."),
        fearScale("after", "قديش بتخوفك هلأ؟", state.after, n => { state.after = n; paint(); }),
        result,
        el("div", { class: "actions" },
          CONFIG.feedbackFormUrl
            ? el("a", { class: "secondary", href: CONFIG.feedbackFormUrl, target: "_blank", rel: "noopener" }, "ساعدنا نحسن الموقع")
            : null,
          button("البدء من جديد", startOver, "secondary"))
      ];
    }
  };

  function flipResult(q, order, picked) {
    const verdict = {
      "الأقوى": "اخترت الجواب الأقوى. شوف ليش.",
      "مقبول": "جواب مقبول، وفي جواب أقوى. شوف ليش."
    }[picked.rating] || "في جواب أقوى، شوف ليش.";
    return [
      el("p", { id: "verdict", class: "verdict", tabIndex: -1 }, verdict),
      el("div", { class: "answers" }, order.map((a, i) =>
        el("article", { class: "answer" + (a.rating === "الأقوى" ? " best" : "") },
          el("p", { class: "tags" },
            el("b", {}, CANDIDATES[i]),
            a === picked ? el("span", { class: "tag" }, "اختيارك") : null,
            a.rating === "ضعيف" ? null : el("span", { class: "tag strong" }, a.rating)),
          el("p", {}, a.text),
          el("p", { class: "comment" }, a.comment)))),
      el("section", {},
        el("h2", {}, "ليش بسألوا هالسؤال؟"),
        el("p", {}, q.why)),
      el("div", { class: "actions" }, button("هلأ دورك", () => go("turn")))
    ];
  }

  function endResult() {
    const { before, after } = state;
    const message =
      after < before ? "الخوف نزل. خذ هالهدوء معك عالمقابلة."
      : before === 1 && after === 1 ? "بلشت مرتاح وضليت مرتاح."
      : "عادي، المرة الثانية بتكون أسهل.";
    // سؤال "صعب" = ما اختار فيه الجواب الأقوى، وما رجع تدرب عليه
    const hard = after < before || after === 1 ? [] : QUESTIONS.filter(q =>
      state.picked[q.id] && state.picked[q.id].rating !== "الأقوى" && !state.retried.has(q.id));
    return [
      el("p", { class: "message", role: "status" }, message),
      hard.length ? el("section", {},
        el("p", {}, "جرب ترجع للأسئلة اللي حسيتها صعبة."),
        el("div", { class: "hard" }, hard.map(q => button(q.question, () => reviewQuestion(q), "secondary"))))
        : null,
      cardSection()
    ].filter(Boolean);
  }

  // ---------- بطاقة النتيجة ----------
  const CARD_FONT = "Alexandria";
  const CARD_COLORS = {
    field: "#ffcf9c", panel: "#fffaf3", ink: "#1d2b33", soft: "#5b5f62", empty: "#e6dccf", accent: "#8a3a10",
    rug: "#f2b678", glow: "#ffe9c4", shade: "#d8412f", bulb: "#fff6dc", metal: "#41525a",
    seatA: "#17706c", seatB: "#a8501c", wood: "#7d4a2b", woodDark: "#5f361d",
    paper: "#fffdf8", glass: "#ffffff", water: "#9fd3dc", other: "#8d7f74", you: "#1d2b33"
  };

  const trainedOn = () => state.done.size ? `تدربت على ${countQuestions(state.done.size)}` : "هالمرة بدون أسئلة";

  async function drawCard() {
    const { before, after } = state, C = CARD_COLORS;
    const canvas = el("canvas", { width: 1080, height: 1350 });
    const ctx = canvas.getContext("2d");
    try {
      await Promise.all([400, 700].map(w => document.fonts.load(`${w} 60px ${CARD_FONT}`, "أ1a")));
    } catch { /* بنرسم بخط الجهاز */ }

    ctx.fillStyle = C.field;
    ctx.fillRect(0, 0, 1080, 1350);
    ctx.save();
    ctx.translate(90, 60);
    ctx.scale(2.5, 2.5);
    const draw = list => list.forEach(([d, c]) => { ctx.fillStyle = C[c]; ctx.fill(new Path2D(d)); });
    const person = (x, c) => {
      ctx.save();
      ctx.translate(x, SEAT_Y);
      draw(PERSON.map(d => [d, c]));
      ctx.restore();
    };
    draw(SHAPES.floor);
    draw(SHAPES.lamp);
    person(SEAT_X.interviewer, "other");
    draw(SHAPES.chairs);
    draw(SHAPES.table);
    person(SEAT_X.candidate, "you");
    ctx.restore();

    ctx.fillStyle = C.panel;
    ctx.fillRect(0, 600, 1080, 750);
    ctx.direction = "rtl";
    ctx.textBaseline = "alphabetic";
    const write = (text, x, y, weight, size, color, align = "right") => {
      ctx.font = `${weight} ${size}px ${CARD_FONT}, Tahoma, sans-serif`;
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.fillText(text, x, y, 920);
    };
    write(CONFIG.siteName, 1000, 720, 700, 80, C.ink);
    write(trainedOn(), 1000, 820, 400, 54, C.ink);
    [["الخوف قبل", before, 970], ["الخوف بعد", after, 1090]].forEach(([label, value, y]) => {
      write(label, 1000, y, 700, 50, C.ink);
      for (let i = 0; i < FEAR_MAX; i++) {
        ctx.fillStyle = i < value ? C.accent : C.empty;
        ctx.fill(new Path2D(dot(640 - i * 76, y - 17, 27)));
      }
      write(`${value} من ${FEAR_MAX}`, 80, y, 700, 50, C.ink, "left");
    });
    ctx.fillStyle = C.empty;
    ctx.fillRect(80, 1165, 920, 3);
    write("غلط هون، مش هناك.", 1000, SITE_URL ? 1240 : 1265, 700, 48, C.accent);
    if (SITE_URL) {
      ctx.direction = "ltr";
      write(SITE_URL.replace(/^https?:\/\//, "").replace(/\/$/, ""), 1000, 1306, 400, 34, C.soft);
    }
    return new Promise((done, fail) => canvas.toBlob(b => b ? done(b) : fail(new Error("canvas")), "image/png"));
  }

  let cardUrl = null;
  function cardSection() {
    const status = el("p", { class: "hint", role: "status" });
    const say = text => { status.textContent = text; };
    const image = el("img", {
      class: "card", width: 1080, height: 1350,
      alt: `بطاقة النتيجة. ${trainedOn()}. الخوف قبل ${state.before} من ${FEAR_MAX}، والخوف بعد ${state.after} من ${FEAR_MAX}.`
    });
    const buttons = el("div", { class: "card-actions" });
    const section = el("section", { class: "result-card" }, image, buttons, status);

    drawCard().then(blob => {
      if (!section.isConnected) return; // المستخدم غير رقمه أو طلع من الشاشة
      if (cardUrl) URL.revokeObjectURL(cardUrl);
      cardUrl = URL.createObjectURL(blob);
      image.src = cardUrl;
      const file = new File([blob], "first-interview.png", { type: "image/png" });
      const text = [state.done.size ? `${trainedOn()} بموقع "${CONFIG.siteName}".` : CONFIG.siteName, SITE_URL].filter(Boolean).join("\n");

      const copy = button("نسخ البطاقة", async () => {
        try {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          say("انتسخت البطاقة.");
        } catch {
          try {
            await navigator.clipboard.writeText(text);
            say("المتصفح ما بنسخ صور، فنسخنا النص بدالها.");
          } catch { say("النسخ مش متاح هون. جرب ضغطة طويلة على الصورة."); }
        }
      });
      const download = button("تنزيل كصورة", () => {
        const link = el("a", { href: cardUrl, download: file.name });
        document.body.append(link);
        link.click();
        link.remove();
      }, "secondary");
      let canShare = false;
      try { canShare = Boolean(navigator.share && navigator.canShare?.({ files: [file] })); } catch { /* مش مدعوم */ }
      const share = button("مشاركة البطاقة", async () => {
        try { await navigator.share({ files: [file], text }); }
        catch (e) {
          if (e.name === "AbortError") return; // المستخدم سكر نافذة المشاركة
          share.replaceWith(copy);
          copy.focus();
          say("المشاركة مش متاحة هون. فيك تنسخ البطاقة أو تنزلها.");
        }
      });
      buttons.replaceChildren(canShare ? share : copy, download);
    }).catch(() => {
      image.replaceWith(el("p", {}, image.alt));
      say("ما قدرنا نعمل الصورة على هالمتصفح.");
    });
    return section;
  }

  // ---------- الرسم ----------
  function paintBar() {
    const s = state.screen;
    $("bar").hidden = s === "start";
    $("finish").style.visibility = s === "end" ? "hidden" : "visible";
    let text = "النهاية", percent = 100;
    if (s !== "end") {
      const step = STEPS.indexOf(s) + 1;
      text = state.review ? "إعادة سؤال" : `سؤال ${state.index + 1} من ${state.order.length}`;
      if (!state.review) percent = Math.round((state.index * STEPS.length + step) / (state.order.length * STEPS.length) * 100);
    }
    $("progress-text").textContent = text;
    $("progress").setAttribute("aria-valuenow", percent);
    $("progress").firstElementChild.style.width = percent + "%";
  }

  function render(focusId) {
    sceneEl.style.setProperty("--from", document.body.dataset.screen === "start" ? 1.24 : 1);
    document.body.dataset.screen = state.screen;
    paintBar();
    screenEl.className = "";
    screenEl.replaceChildren(...screens[state.screen]().filter(Boolean));
    const target = focusId ? $(focusId) : screenEl.querySelector("h1");
    target.tabIndex = -1;
    if (!focusId) {
      scrollTo(0, 0);
      // الكلام بيطلع أول ما الواحد يوصل كرسيه
      const moved = sitAt(state.screen === "flip" ? "interviewer" : "candidate");
      screenEl.className = moved ? "enter-late" : "enter";
    }
    target.focus({ preventScroll: !focusId });
    if (focusId) target.scrollIntoView({ block: "center" });
  }

  $("back").addEventListener("click", () => travel(1));
  $("finish").addEventListener("click", finish);
  $("sound").addEventListener("click", () => { sound.toggle(); paintSound(); });
  paintSound();
  document.title = CONFIG.siteName;
  reset();
  const old = history.state?.depth; // تحديث الصفحة بنص الجولة: منرجع لأول شاشة بالـ history
  remember(true);
  if (old) history.go(-old);
  render();
  document.activeElement.blur();
}
