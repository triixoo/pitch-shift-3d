/* Pitch Shift 3D — three.js stadium and players. Draws a "view" object:
   { players:[{x,z,face,spd,st,team,num,role}], ball:{x,y,z,spin}, ctrl: Map(playerIdx -> {color,name,local}) , dir0 } */
(() => {
  'use strict';
  const T = window.THREE, { HL, HW, GW, GH, BR, ROSTERS, clamp } = window.PS;
  const KITS = [
    { shirt: '#2669c1', side: '#194e92', shorts: '#eef8fa', socks: '#2669c1', num: '#ffffff', gk: '#e8d33a' },
    { shirt: '#dc4538', side: '#ab302d', shorts: '#352d3b', socks: '#dc4538', num: '#fff0d9', gk: '#3ad18a' }
  ];
  const SKIN = ['#f1c7a5', '#d9a47c', '#b47a53', '#8a5a3c', '#f5d3b8'];
  const HAIR = ['#2b1d14', '#6b4a2b', '#141414', '#c9a15d', '#3a2a1e'];

  function canvasTex(w, h, draw) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
  }

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.gl = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
      this.gl.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      this.gl.shadowMap.enabled = true;
      this.gl.shadowMap.type = T.PCFSoftShadowMap;
      this.gl.outputColorSpace = T.SRGBColorSpace;
      this.gl.toneMapping = T.ACESFilmicToneMapping;
      this.gl.toneMappingExposure = 1.05;
      this.scene = new T.Scene();
      this.scene.background = new T.Color('#0a1220');
      this.scene.fog = new T.Fog('#0a1220', 160, 330);
      this.cam = new T.PerspectiveCamera(32, 16 / 9, 0.5, 600);
      this.cam.position.set(0, 30, -80);
      this.camMode = 'broadcast';
      this.camLook = new T.Vector3();
      this.shake = 0;
      this.buildLights();
      this.buildPitch();
      this.buildGoals();
      this.buildStadium();
      this.buildBall();
      this.players = [];
      for (let t = 0; t < 2; t++) ROSTERS[t].players.forEach(([num], k) => this.players.push(this.makePlayer(t, k, num)));
      this.ctrlRings = [];
      this.labels = new Map();
    }
    buildLights() {
      this.scene.add(new T.HemisphereLight('#bcd4ff', '#2a3d22', 0.85));
      const sun = new T.DirectionalLight('#fff6e8', 1.9);
      sun.position.set(-40, 80, -30);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      const s = sun.shadow.camera; s.left = -70; s.right = 70; s.top = 50; s.bottom = -50; s.near = 10; s.far = 220;
      sun.shadow.bias = -0.0004;
      this.scene.add(sun); this.sun = sun;
      const fill = new T.DirectionalLight('#9fc3ff', 0.45); fill.position.set(50, 40, 60); this.scene.add(fill);
    }
    buildPitch() {
      const W = 2400, H = Math.round(W * (HW * 2 + 12) / (HL * 2 + 12));
      const sx = W / (HL * 2 + 12), sy = H / (HW * 2 + 12);
      const px = x => (x + HL + 6) * sx, py = z => (z + HW + 6) * sy;
      const tex = canvasTex(W, H, (g) => {
        g.fillStyle = '#2f7a35'; g.fillRect(0, 0, W, H);
        const stripes = 18;
        for (let i = 0; i < stripes; i++) {
          g.fillStyle = i % 2 ? '#2d7432' : '#358a3b';
          g.fillRect(px(-HL + i * (HL * 2 / stripes)), py(-HW), (HL * 2 / stripes) * sx + 1, HW * 2 * sy);
        }
        // subtle noise
        const img = g.getImageData(0, 0, W, H), d = img.data;
        for (let i = 0; i < d.length; i += 4) { const n = (Math.random() - .5) * 10; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
        g.putImageData(img, 0, 0);
        g.strokeStyle = 'rgba(245,250,245,.92)'; g.lineWidth = 0.12 * sx; g.lineCap = 'round';
        const rect = (x0, z0, x1, z1) => g.strokeRect(px(x0), py(z0), (x1 - x0) * sx, (z1 - z0) * sy);
        rect(-HL, -HW, HL, HW);
        g.beginPath(); g.moveTo(px(0), py(-HW)); g.lineTo(px(0), py(HW)); g.stroke();
        const circ = (x, z, r, a0 = 0, a1 = Math.PI * 2) => { g.beginPath(); g.ellipse(px(x), py(z), r * sx, r * sy, 0, a0, a1); g.stroke(); };
        circ(0, 0, 9.15);
        g.fillStyle = 'rgba(245,250,245,.92)';
        const dot = (x, z) => { g.beginPath(); g.ellipse(px(x), py(z), .22 * sx, .22 * sy, 0, 0, 7); g.fill(); };
        dot(0, 0);
        for (const s of [-1, 1]) {
          const gx = s * HL;
          rect(Math.min(gx, gx - s * 16.5), -20.16, Math.max(gx, gx - s * 16.5), 20.16);
          rect(Math.min(gx, gx - s * 5.5), -9.16, Math.max(gx, gx - s * 5.5), 9.16);
          dot(gx - s * 11, 0);
          const a = Math.acos(5.5 / 9.15);
          if (s > 0) circ(gx - 11, 0, 9.15, Math.PI - a, Math.PI + a); else circ(gx + 11, 0, 9.15, -a, a);
          for (const c of [-1, 1]) {
            const cx = gx, cz = c * HW;
            const st = s > 0 ? (c > 0 ? Math.PI : Math.PI / 2) : (c > 0 ? -Math.PI / 2 : 0);
            const base = s > 0 ? (c > 0 ? Math.PI : Math.PI / 2) : (c > 0 ? 3 * Math.PI / 2 : 0);
            circ(cx, cz, 1, base, base + Math.PI / 2);
          }
        }
      });
      tex.anisotropy = this.gl.capabilities.getMaxAnisotropy();
      const pitch = new T.Mesh(new T.PlaneGeometry(HL * 2 + 12, HW * 2 + 12), new T.MeshStandardMaterial({ map: tex, roughness: 0.92 }));
      pitch.rotation.x = -Math.PI / 2; pitch.receiveShadow = true; this.scene.add(pitch);
      const apron = new T.Mesh(new T.PlaneGeometry(220, 160), new T.MeshStandardMaterial({ color: '#1f4d25', roughness: 1 }));
      apron.rotation.x = -Math.PI / 2; apron.position.y = -0.02; apron.receiveShadow = true; this.scene.add(apron);
    }
    buildGoals() {
      const white = new T.MeshStandardMaterial({ color: '#f4f6f8', roughness: .35, metalness: .1 });
      const netMat = new T.LineBasicMaterial({ color: '#e8eef2', transparent: true, opacity: .55 });
      this.nets = [];
      for (const s of [-1, 1]) {
        const g = new T.Group(); g.position.x = s * HL;
        const r = 0.06;
        for (const z of [-GW, GW]) { const post = new T.Mesh(new T.CylinderGeometry(r, r, GH, 12), white); post.position.set(0, GH / 2, z); post.castShadow = true; g.add(post); }
        const bar = new T.Mesh(new T.CylinderGeometry(r, r, GW * 2 + r * 2, 12), white); bar.rotation.x = Math.PI / 2; bar.position.set(0, GH, 0); bar.castShadow = true; g.add(bar);
        const depth = 2.0 * s;
        const pts = [];
        const step = 0.25;
        // back net
        for (let z = -GW; z <= GW + 1e-6; z += step) pts.push(depth, 0, z, depth * 0.85, GH * 0.95, z);
        for (let y = 0; y <= GH; y += step) pts.push(depth * (1 - 0.15 * y / GH), y, -GW, depth * (1 - 0.15 * y / GH), y, GW);
        // roof
        for (let z = -GW; z <= GW + 1e-6; z += step) pts.push(0, GH, z, depth * .85, GH * .95, z);
        for (let x = 0; Math.abs(x) <= Math.abs(depth * .85) + 1e-6; x += step * s) pts.push(x, GH - (x / depth) * .12, -GW, x, GH - (x / depth) * .12, GW);
        // sides
        for (const z of [-GW, GW]) {
          for (let x = 0; Math.abs(x) <= Math.abs(depth) + 1e-6; x += step * s) pts.push(x, 0, z, x * (1 - .15 * (Math.abs(x) / 2)), GH - (x / depth) * .12, z);
          for (let y = 0; y <= GH; y += step) pts.push(0, y, z, depth * (1 - 0.15 * y / GH), y, z);
        }
        const geo = new T.BufferGeometry(); geo.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
        const net = new T.LineSegments(geo, netMat); g.add(net); this.nets.push({ g: net, s, wobble: 0 });
        const backPost = new T.Mesh(new T.CylinderGeometry(.03, .03, GH, 6), white); backPost.position.set(depth, GH / 2, -GW); g.add(backPost);
        const bp2 = backPost.clone(); bp2.position.z = GW; g.add(bp2);
        this.scene.add(g);
      }
      // corner flags
      const flagMat = new T.MeshStandardMaterial({ color: '#ccf568', side: T.DoubleSide });
      for (const x of [-HL, HL]) for (const z of [-HW, HW]) {
        const pole = new T.Mesh(new T.CylinderGeometry(.025, .025, 1.5, 6), white); pole.position.set(x, .75, z); this.scene.add(pole);
        const flag = new T.Mesh(new T.PlaneGeometry(.45, .32), flagMat); flag.position.set(x + .22 * Math.sign(-x), 1.32, z); this.scene.add(flag);
      }
    }
    buildStadium() {
      // ad boards
      const adTex = canvasTex(1024, 64, (g, w, h) => {
        g.fillStyle = '#0e141b'; g.fillRect(0, 0, w, h);
        const words = ['PITCH SHIFT 3D', 'СЕВЕР', 'ФЕНИКС', 'ОНЛАЙН-МАТЧ'];
        g.font = '900 40px "Shift Roboto", Arial'; g.textBaseline = 'middle';
        let x = 20; let i = 0;
        while (x < w) { const word = words[i++ % words.length]; g.fillStyle = i % 2 ? '#ccf568' : '#e9eef3'; g.fillText(word, x, h / 2 + 2); x += g.measureText(word).width + 60; }
      });
      adTex.wrapS = T.RepeatWrapping;
      this.adTex = adTex;
      const adMat = new T.MeshStandardMaterial({ map: adTex, emissive: '#ffffff', emissiveMap: adTex, emissiveIntensity: .55, roughness: .6 });
      const boards = [[0, -(HW + 5), HL * 2 + 10, 0], [0, HW + 5, HL * 2 + 10, Math.PI], [-(HL + 5), 0, HW * 2 + 6, Math.PI / 2], [HL + 5, 0, HW * 2 + 6, -Math.PI / 2]];
      for (const [x, z, len, ry] of boards) {
        const t = adTex.clone(); t.needsUpdate = true; t.repeat.set(len / 30, 1); t.wrapS = T.RepeatWrapping;
        const m = adMat.clone(); m.map = t; m.emissiveMap = t;
        const b = new T.Mesh(new T.BoxGeometry(len, 0.9, 0.15), m); b.position.set(x, .45, z); b.rotation.y = ry; this.scene.add(b);
      }
      // crowd stands
      const crowdTex = canvasTex(512, 256, (g, w, h) => {
        g.fillStyle = '#141b26'; g.fillRect(0, 0, w, h);
        const cols = ['#2669c1', '#3d7fd6', '#dc4538', '#e86a55', '#d8dde3', '#1d2633', '#ccf568', '#f0c070', '#5b6b7d'];
        for (let row = 0; row < 32; row++) for (let c = 0; c < 64; c++) {
          if (Math.random() < .12) continue;
          const side = c < 32 ? 0 : 1;
          const pal = Math.random() < .55 ? (side ? [cols[2], cols[3]] : [cols[0], cols[1]]) : cols;
          g.fillStyle = pal[Math.floor(Math.random() * pal.length)];
          g.fillRect(c * 8 + 1, row * 8 + 2, 6, 6);
          g.fillStyle = '#e8c4a0'; g.fillRect(c * 8 + 2, row * 8, 4, 2.5);
        }
      });
      crowdTex.wrapS = crowdTex.wrapT = T.RepeatWrapping;
      const standMat = new T.MeshStandardMaterial({ map: crowdTex, roughness: 1, emissive: '#ffffff', emissiveMap: crowdTex, emissiveIntensity: .18 });
      const concrete = new T.MeshStandardMaterial({ color: '#202833', roughness: .95 });
      const mk = (len, x, z, ry) => {
        const g = new T.Group(); g.position.set(x, 0, z); g.rotation.y = ry;
        const tiers = 3;
        for (let i = 0; i < tiers; i++) {
          const depth = 14, h = 9;
          const geo = new T.PlaneGeometry(len, Math.hypot(depth, h));
          const t = crowdTex.clone(); t.needsUpdate = true; t.repeat.set(len / 20, 2.2); t.wrapS = t.wrapT = T.RepeatWrapping;
          const m = standMat.clone(); m.map = t; m.emissiveMap = t;
          const mesh = new T.Mesh(geo, m);
          mesh.position.set(0, 1.5 + i * (h + 2) + h / 2, -(i * (depth + 1)) - depth / 2);
          mesh.rotation.x = -Math.atan2(h, depth) + 0; mesh.rotation.x = -(Math.PI / 2 - Math.atan2(depth, h));
          g.add(mesh);
          const lip = new T.Mesh(new T.BoxGeometry(len, 2, 1), concrete); lip.position.set(0, 1.5 + i * (h + 2) + h + 1, -(i * (depth + 1)) - depth - .5); g.add(lip);
        }
        const roof = new T.Mesh(new T.BoxGeometry(len + 8, 1, 30), concrete); roof.position.set(0, 40, -32); g.add(roof);
        const back = new T.Mesh(new T.BoxGeometry(len + 8, 42, 2), concrete); back.position.set(0, 20, -47); g.add(back);
        this.scene.add(g);
      };
      mk(HL * 2 + 16, 0, -(HW + 9), 0);
      mk(HL * 2 + 16, 0, HW + 9, Math.PI);
      mk(HW * 2 + 14, -(HL + 9), 0, -Math.PI / 2 * -1);
      mk(HW * 2 + 14, HL + 9, 0, -Math.PI / 2);
      // floodlight glows
      const glowTex = canvasTex(64, 64, (g) => { const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,255,240,1)'); r.addColorStop(.3, 'rgba(255,250,220,.5)'); r.addColorStop(1, 'rgba(255,250,220,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); });
      for (const x of [-1, 1]) for (const z of [-1, 1]) {
        const s = new T.Sprite(new T.SpriteMaterial({ map: glowTex, depthWrite: false, blending: T.AdditiveBlending }));
        s.position.set(x * (HL + 22), 52, z * (HW + 24)); s.scale.set(22, 22, 1); this.scene.add(s);
        const panel = new T.Mesh(new T.BoxGeometry(8, 4, 1), new T.MeshStandardMaterial({ color: '#fffbe8', emissive: '#fffbe8', emissiveIntensity: 1.4 }));
        panel.position.copy(s.position); panel.lookAt(0, 0, 0); this.scene.add(panel);
        const mast = new T.Mesh(new T.CylinderGeometry(.6, .9, 52, 8), concrete); mast.position.set(x * (HL + 23), 26, z * (HW + 25)); this.scene.add(mast);
      }
    }
    buildBall() {
      const tex = canvasTex(256, 128, (g, w, h) => {
        g.fillStyle = '#f7f7f4'; g.fillRect(0, 0, w, h);
        g.fillStyle = '#1b1f24';
        const spots = [[32, 30], [96, 64], [160, 30], [224, 64], [32, 98], [160, 98], [96, 8], [224, 120]];
        for (const [x, y] of spots) { g.beginPath(); for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2 - Math.PI / 2; g.lineTo(x + Math.cos(a) * 14, y + Math.sin(a) * 12); } g.closePath(); g.fill(); }
        g.strokeStyle = '#ccf568'; g.lineWidth = 4; g.beginPath(); g.moveTo(0, 64); g.lineTo(w, 64); g.stroke();
      });
      this.ball = new T.Mesh(new T.SphereGeometry(BR * 1.25, 24, 16), new T.MeshStandardMaterial({ map: tex, roughness: .45 }));
      this.ball.castShadow = true; this.scene.add(this.ball);
      const shTex = canvasTex(64, 64, (g) => { const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(0,0,0,.55)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); });
      this.shadowTex = shTex;
      this.ballShadow = new T.Mesh(new T.PlaneGeometry(.6, .6), new T.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false }));
      this.ballShadow.rotation.x = -Math.PI / 2; this.ballShadow.position.y = .015; this.scene.add(this.ballShadow);
      this.ballAxis = new T.Vector3(1, 0, 0); this.ballPrev = new T.Vector3();
    }
    numberTex(team, num, gk) {
      const kit = KITS[team];
      return canvasTex(128, 128, (g, w, h) => {
        g.fillStyle = gk ? kit.gk : kit.shirt; g.fillRect(0, 0, w, h);
        g.fillStyle = gk ? '#14181e' : kit.num; g.font = '900 78px "Shift Roboto", Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(num), w / 2, h / 2 + 6);
      });
    }
    makePlayer(team, k, num) {
      const kit = KITS[team], gk = k === 0;
      const shirt = new T.MeshStandardMaterial({ color: gk ? kit.gk : kit.shirt, roughness: .7 });
      const shorts = new T.MeshStandardMaterial({ color: gk ? '#1b1f26' : kit.shorts, roughness: .8 });
      const socks = new T.MeshStandardMaterial({ color: gk ? kit.gk : kit.socks, roughness: .8 });
      const skin = new T.MeshStandardMaterial({ color: SKIN[(num * 7 + team * 3) % SKIN.length], roughness: .7 });
      const hair = new T.MeshStandardMaterial({ color: HAIR[(num * 3 + team) % HAIR.length], roughness: .9 });
      const boots = new T.MeshStandardMaterial({ color: '#111', roughness: .5 });
      const root = new T.Group();
      const body = new T.Group(); root.add(body);
      const cast = m => { m.castShadow = true; return m; };
      const torso = cast(new T.Mesh(new T.CapsuleGeometry(.2, .42, 4, 10), shirt)); torso.position.y = 1.22; torso.scale.set(1.15, 1, .75); body.add(torso);
      const back = new T.Mesh(new T.PlaneGeometry(.34, .34), new T.MeshStandardMaterial({ map: this.numberTex(team, num, gk), roughness: .7 }));
      back.position.set(-.155, 1.27, 0); back.rotation.y = -Math.PI / 2; body.add(back);
      const front = back.clone(); front.scale.set(.5, .5, .5); front.position.set(.155, 1.33, .07); front.rotation.y = Math.PI / 2; body.add(front);
      const hip = cast(new T.Mesh(new T.CapsuleGeometry(.19, .12, 4, 10), shorts)); hip.position.y = .88; hip.scale.set(1.1, 1, .8); body.add(hip);
      const head = cast(new T.Mesh(new T.SphereGeometry(.13, 14, 10), skin)); head.position.y = 1.67; body.add(head);
      const hr = new T.Mesh(new T.SphereGeometry(.137, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2.1), hair); hr.position.y = 1.69; hr.rotation.z = .25; body.add(hr);
      const limb = (r, len, mat) => { const g = new T.Group(); const m = cast(new T.Mesh(new T.CapsuleGeometry(r, len, 3, 8), mat)); m.position.y = -len / 2 - r; g.add(m); return g; };
      const legs = [], arms = [];
      for (const s of [-1, 1]) {
        const thigh = limb(.075, .3, shorts); thigh.position.set(0, .86, s * .1); body.add(thigh);
        const shin = limb(.062, .34, socks); shin.position.y = -.45; thigh.add(shin);
        const foot = cast(new T.Mesh(new T.BoxGeometry(.24, .07, .1), boots)); foot.position.set(.06, -.46, 0); shin.add(foot);
        legs.push({ thigh, shin });
        const arm = limb(.055, .42, s ? shirt : shirt); arm.position.set(0, 1.47, s * .27); body.add(arm);
        const hand = new T.Mesh(new T.SphereGeometry(.055, 8, 6), gk ? new T.MeshStandardMaterial({ color: '#f2f2f2' }) : skin); hand.position.y = -.56; arm.add(hand);
        arms.push(arm);
      }
      const shadow = new T.Mesh(new T.PlaneGeometry(1.1, 1.1), new T.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2; shadow.position.y = .012; root.add(shadow);
      const ring = new T.Mesh(new T.RingGeometry(.55, .72, 32), new T.MeshBasicMaterial({ color: '#ccf568', transparent: true, opacity: .95, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = .03; ring.visible = false; root.add(ring);
      const arrow = new T.Mesh(new T.ConeGeometry(.16, .3, 3), new T.MeshBasicMaterial({ color: '#ccf568' }));
      arrow.rotation.x = Math.PI; arrow.position.y = 2.25; arrow.visible = false; root.add(arrow);
      const scale = .96 + ((num * 13) % 9) / 100;
      root.scale.setScalar(scale);
      this.scene.add(root);
      return { root, body, legs, arms, ring, arrow, phase: Math.random() * 6, kickT: 0, team, num, gk, label: null };
    }
    makeLabel(text, color) {
      const tex = canvasTex(256, 64, (g, w, h) => {
        g.font = '800 30px "Shift Roboto", Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
        const tw = g.measureText(text).width + 24;
        g.fillStyle = 'rgba(10,15,22,.8)'; g.beginPath(); g.roundRect((w - tw) / 2, 10, tw, 44, 10); g.fill();
        g.fillStyle = color; g.fillText(text, w / 2, 33);
      });
      const s = new T.Sprite(new T.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
      s.scale.set(2.4, .6, 1); s.position.y = 2.7; s.renderOrder = 10;
      return s;
    }
    onEvent(ev) {
      if (ev.k === 'kick' || ev.k === 'header') { const p = this.players[ev.p]; if (p) p.kickT = ev.k === 'header' ? -0.3 : 0.32; }
      if (ev.k === 'net' || ev.k === 'goal') { for (const n of this.nets) n.wobble = 1; }
      if (ev.k === 'post') this.shake = .25;
    }
    setCamera(mode) { this.camMode = mode; this.camInit = false; }
    resize() {
      const r = this.canvas.getBoundingClientRect();
      const w = Math.max(10, r.width | 0), h = Math.max(10, r.height | 0);
      if (w === this.w && h === this.h) return;
      this.w = w; this.h = h;
      this.gl.setSize(w, h, false);
      this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    }
    // camera ground basis for input mapping
    inputBasis() {
      const f = new T.Vector3(); this.cam.getWorldDirection(f); f.y = 0; f.normalize();
      return { fx: f.x, fz: f.z, rx: -f.z, rz: f.x };
    }
    draw(view, dt) {
      this.resize();
      const ps = view.players;
      for (let i = 0; i < ps.length; i++) this.updatePlayer(this.players[i], ps[i], view, dt, i);
      // ball
      const b = view.ball;
      const pos = new T.Vector3(b.x, b.y + 0.02, b.z);
      const mv = pos.clone().sub(this.ballPrev); mv.y = 0;
      const ml = mv.length();
      if (ml > 1e-4 && ml < 5) { const axis = new T.Vector3(mv.z, 0, -mv.x).normalize(); this.ball.rotateOnWorldAxis(axis, ml / BR / 1.25); }
      this.ballPrev.copy(pos);
      this.ball.position.copy(pos);
      this.ballShadow.position.set(b.x, .015, b.z);
      const sh = clamp(1 - b.y / 8, .2, 1); this.ballShadow.scale.setScalar(1 + b.y * .15); this.ballShadow.material.opacity = sh;
      for (const n of this.nets) { if (n.wobble > 0) { n.wobble = Math.max(0, n.wobble - dt * 1.4); n.g.scale.x = 1 + Math.sin(n.wobble * 30) * .06 * n.wobble; } }
      this.adTex.offset.x = (this.adTex.offset.x + dt * .02) % 1;
      this.updateCamera(view, dt);
      this.gl.render(this.scene, this.cam);
    }
    updatePlayer(r, p, view, dt, i) {
      r.root.position.set(p.x, 0, p.z);
      const lastZ = r.lastZ; r.lastZ = p.z;
      r.root.rotation.y = -p.face;
      const spd = p.spd || 0;
      r.phase += dt * (spd * 1.55 + (spd > .3 ? 2 : 0));
      const amp = clamp(spd / 8, 0, 1) * 0.95;
      const s = Math.sin(r.phase);
      const body = r.body;
      body.rotation.set(0, 0, 0); body.position.set(0, 0, 0);
      // running cycle (legs swing around z since player faces +x)
      r.legs[0].thigh.rotation.z = s * amp; r.legs[1].thigh.rotation.z = -s * amp;
      r.legs[0].shin.rotation.z = -Math.max(0, -s) * amp * 1.3; r.legs[1].shin.rotation.z = -Math.max(0, s) * amp * 1.3;
      r.arms[0].rotation.z = -s * amp * .8; r.arms[1].rotation.z = s * amp * .8;
      r.arms[0].rotation.x = -.08; r.arms[1].rotation.x = .08;
      body.position.y = Math.abs(Math.cos(r.phase)) * amp * .06;
      body.rotation.z = -amp * .12;
      if (r.kickT > 0) {
        r.kickT -= dt; const k = 1 - r.kickT / .32;
        r.legs[1].thigh.rotation.z = Math.sin(k * Math.PI) * 1.3 - .4 * (1 - k);
        r.legs[1].shin.rotation.z = -Math.max(0, .8 - k * 1.6);
        r.arms[0].rotation.x = -.6;
      } else if (r.kickT < 0) {
        r.kickT += dt; body.position.y = .25 * Math.sin(-r.kickT / .3 * Math.PI); body.rotation.z = -.25;
      }
      const st = p.st;
      if (st === 2) { // slide
        body.rotation.z = .95; body.position.y = .25;
        r.legs[0].thigh.rotation.z = 1.4; r.legs[1].thigh.rotation.z = 1.0;
      } else if (st === 3) {
        body.rotation.z = .25; body.position.y = -.1;
      } else if (st === 4) { // dive: roll sideways toward the movement
        const dz = p.z - (lastZ ?? p.z); if (Math.abs(dz) > 1e-3) r.diveSide = Math.sign(dz * Math.cos(p.face)) || 1;
        body.rotation.x = (r.diveSide || 1) * 1.25; body.position.y = .55;
        r.arms[0].rotation.x = -2.6; r.arms[1].rotation.x = 2.6;
      } else if (st === 5) {
        r.arms[0].rotation.x = -2.5 + Math.sin(r.phase * 2) * .3; r.arms[1].rotation.x = 2.5 - Math.sin(r.phase * 2) * .3;
        body.position.y += Math.abs(Math.sin(performance.now() / 160 + i)) * .2;
      } else if (st === 6 || p.holding) {
        r.arms[0].rotation.x = -.3; r.arms[1].rotation.x = .3; r.arms[0].rotation.z = r.arms[1].rotation.z = 1.2;
      }
      const c = view.ctrl.get(i);
      r.ring.visible = !!c; r.arrow.visible = !!c;
      if (c) {
        r.ring.material.color.set(c.color); r.arrow.material.color.set(c.color);
        r.arrow.position.y = 2.3 + Math.sin(performance.now() / 220) * .08;
        r.ring.material.opacity = c.local ? .95 : .7;
        const key = c.name + c.color;
        if (view.showNames && r.labelKey !== key) {
          if (r.label) r.root.remove(r.label);
          r.label = this.makeLabel(c.name, c.color); r.root.add(r.label); r.labelKey = key;
        }
      }
      if (r.label) r.label.visible = !!c && view.showNames && r.labelKey === (c && c.name + c.color);
    }
    updateCamera(view, dt) {
      const b = view.ball, mode = this.camMode;
      const local = view.localPlayer != null ? view.players[view.localPlayer] : null;
      let pos, look, fov;
      if (mode === 'wide') {
        pos = new T.Vector3(b.x * .25, 78, 72); look = new T.Vector3(b.x * .3, 0, -2); fov = 38;
      } else if (mode === 'player' && local) {
        const d = view.attackDir || 1;
        const fx = local.x * .7 + b.x * .3, fz = local.z * .7 + b.z * .3;
        pos = new T.Vector3(fx - d * 15, 8.5, fz * .9); look = new T.Vector3(fx + d * 12, 0, fz); fov = 50;
      } else {
        const tx = clamp(b.x, -HL + 14, HL - 14), tz = clamp(b.z, -HW, HW);
        pos = new T.Vector3(tx * .9, 33, HW + 38); look = new T.Vector3(tx, 0, tz * .4 - 3); fov = 33;
      }
      const k = this.camInit ? 1 - Math.exp(-dt * (mode === 'player' ? 3.5 : 2.4)) : 1;
      this.camInit = true;
      this.cam.position.lerp(pos, k);
      this.camLook.lerp(look, k);
      if (this.shake > 0) { this.shake -= dt; this.cam.position.x += (Math.random() - .5) * this.shake; this.cam.position.y += (Math.random() - .5) * this.shake; }
      this.cam.lookAt(this.camLook);
      if (Math.abs(this.cam.fov - fov) > .05) { this.cam.fov += (fov - this.cam.fov) * Math.min(1, k * 2); this.cam.updateProjectionMatrix(); }
    }
    project(x, y, z) {
      const v = new T.Vector3(x, y, z).project(this.cam);
      return { x: (v.x + 1) / 2 * this.w, y: (1 - v.y) / 2 * this.h, vis: v.z < 1 };
    }
  }
  window.PS.Renderer = Renderer;
  window.PS.KITS = KITS;
})();
