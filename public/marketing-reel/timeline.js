(function(){
  // ---- fit the fixed 1920x1080 stage to the viewport ----
  function fit(){
    var w = window.innerWidth, h = window.innerHeight;
    var s = Math.min(w/1920, h/1080);
    document.getElementById('stage').style.transform = 'scale(' + s + ')';
  }
  fit(); window.addEventListener('resize', fit);

  // ---- sparse bokeh field ----
  var layer = document.getElementById('bokeh-layer');
  var cols = ['#8b5cf6','#22d3ee','#34d399'];
  var bokehEls = [];
  for (var i=0;i<9;i++){
    var d = document.createElement('div');
    d.className = 'bokeh';
    var size = 40 + Math.random()*90;
    d.style.width = size+'px'; d.style.height = size+'px';
    d.style.left = (Math.random()*100)+'%';
    d.style.top = (Math.random()*100)+'%';
    d.style.background = 'radial-gradient(circle, '+cols[i%3]+'55, transparent 70%)';
    layer.appendChild(d);
    bokehEls.push(d);
  }
  gsap.to(bokehEls, {
    y: function(){ return (Math.random()*2-1)*120; },
    x: function(){ return (Math.random()*2-1)*120; },
    duration: function(){ return 18 + Math.random()*14; },
    ease: 'sine.inOut',
    repeat: -1,
    yoyo: true,
    stagger: 0.4
  });

  // ---- master timeline ----
  var tl = gsap.timeline({ paused: true });

  function sceneIn(id, dur){ return { targets: '#'+id, dur: dur }; }

  // Scene 0: Logo intro  (0 - 4.2s)
  tl.set('#s0', { opacity: 1 }, 0);
  tl.fromTo('#s0 .logo-sq', { scale: .4, opacity: 0 }, { scale: 1, opacity: 1, duration: 1.1, ease: 'back.out(1.6)' }, 0.15);
  tl.fromTo('#s0 .logo-word', { opacity: 0, x: -16 }, { opacity: 1, x: 0, duration: .9, ease: 'power2.out' }, 0.35);
  tl.fromTo('#s0 .tagline', { opacity: 0, y: 14, filter: 'blur(6px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 1, ease: 'power2.out' }, 0.9);
  tl.to('#s0', { opacity: 0, duration: .6, ease: 'power1.inOut' }, 3.6);

  // Helper to build a device scene with Ken Burns + caption
  function deviceScene(sceneId, capId, start, hold, kbFrom, kbTo){
    var fadeIn = 0.7, fadeOut = 0.6;
    tl.fromTo('#'+sceneId, { opacity: 0 }, { opacity: 1, duration: fadeIn, ease: 'power2.out' }, start);
    tl.fromTo('#'+sceneId+' .frame-wrap', { scale: .96, opacity: 0, y: 18 }, { scale: 1, opacity: 1, y: 0, duration: fadeIn + .15, ease: 'power3.out' }, start);
    tl.fromTo('#'+sceneId+' .frame-img-wrap img', kbFrom, Object.assign({ duration: hold + fadeIn, ease: 'none' }, kbTo), start);
    tl.to('#'+sceneId, { opacity: 0, duration: fadeOut, ease: 'power1.inOut' }, start + fadeIn + hold);

    tl.fromTo('#'+capId+' .cap-tag', { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: .6, ease: 'power2.out' }, start + 0.35);
    tl.fromTo('#'+capId+' .cap-h', { opacity: 0, y: 18, filter: 'blur(8px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: .8, ease: 'power2.out' }, start + 0.5);
    tl.to('#'+capId, { opacity: 0, duration: fadeOut, ease: 'power1.inOut' }, start + fadeIn + hold);
  }

  // Scene 1: Hero  (4.2 - 10.2)
  deviceScene('s1','c1', 4.2, 5.3,
    { scale: 1.06, xPercent: 0, yPercent: -1 },
    { scale: 1.14, xPercent: -1.2, yPercent: -3 });

  // Scene 2: Industries (10.4 - 16.4)
  deviceScene('s2','c2', 10.4, 5.3,
    { scale: 1.08, yPercent: -2 },
    { scale: 1.0, yPercent: -8 });

  // Scene 3: Cube / trust (16.6 - 23.1)
  deviceScene('s3','c3', 16.6, 5.8,
    { scale: 1.05, yPercent: 0 },
    { scale: 1.13, yPercent: -2 });

  // Scene 4: Onboarding (23.3 - 29.3)
  deviceScene('s4','c4', 23.3, 5.3,
    { scale: 1.1, yPercent: -1 },
    { scale: 1.02, yPercent: -4 });

  // Scene 5: Employer CTA (29.5 - 36.0)
  deviceScene('s5','c5', 29.5, 5.8,
    { scale: 1.06, yPercent: -3 },
    { scale: 1.14, yPercent: -7 });

  // Scene 6: End card (36.8 - 47.0)
  var endStart = 36.8;
  tl.fromTo('#s6', { opacity: 0 }, { opacity: 1, duration: .8, ease: 'power2.out' }, endStart);
  tl.fromTo('#s6 .logo-sq', { scale: .5, opacity: 0 }, { scale: 1, opacity: 1, duration: 1, ease: 'back.out(1.5)' }, endStart + 0.1);
  tl.fromTo('#s6 .logo-word', { opacity: 0, x: -14 }, { opacity: 1, x: 0, duration: .8 }, endStart + 0.3);
  tl.fromTo('#s6 .tagline', { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: .8 }, endStart + 0.7);
  tl.fromTo('#s6 .end-cta', { opacity: 0, y: 14, scale: .92 }, { opacity: 1, y: 0, scale: 1, duration: .8, ease: 'back.out(1.4)' }, endStart + 1.1);
  tl.fromTo('#s6 .end-url', { opacity: 0 }, { opacity: 1, duration: .8 }, endStart + 1.5);
  tl.to('#s6', { opacity: 0, duration: 1, ease: 'power1.inOut' }, endStart + 9.2);

  // expose for debugging / scrub
  window.__tl = tl;
  tl.play(0);

  var bed = document.getElementById('bed');
  var btn = document.getElementById('soundbtn');
  btn.addEventListener('click', function(){
    bed.currentTime = tl.time ? tl.time() : 0;
    bed.volume = 0.9;
    bed.play().then(function(){ btn.style.display = 'none'; }).catch(function(){});
  });
})();
