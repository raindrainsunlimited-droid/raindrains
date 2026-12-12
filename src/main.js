(function () {
  var t = false
  function onScroll() {
    var s = window.scrollY > 80
    if (s !== t) { t = s; document.body.classList.toggle('scrolled', s) }
  }
  window.addEventListener('scroll', onScroll, { passive: true }); onScroll()

  var burger = document.getElementById('burger')
  var drawer = document.getElementById('drawer')
  var close = document.getElementById('drawerClose')
  function setMenu(open) {
    if (!drawer) return
    drawer.classList.toggle('open', open)
    if (burger) burger.setAttribute('aria-expanded', String(open))
    document.body.style.overflow = open ? 'hidden' : ''
  }
  burger && burger.addEventListener('click', function () { setMenu(true) })
  close && close.addEventListener('click', function () { setMenu(false) })
  drawer && drawer.querySelectorAll('a').forEach(function (a) {
    a.addEventListener('click', function () { setMenu(false) })
  })
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setMenu(false) })

  document.querySelectorAll('.faq-q').forEach(function (q) {
    q.addEventListener('click', function () { q.closest('.faq-item').classList.toggle('open') })
  })

  document.querySelectorAll('.yt-facade').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var id = btn.getAttribute('data-yt-id')
      var iframe = document.createElement('iframe')
      iframe.src = 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0'
      iframe.title = btn.getAttribute('aria-label') || 'YouTube video'
      iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture'
      iframe.allowFullscreen = true
      btn.innerHTML = ''
      btn.appendChild(iframe)
      btn.disabled = true
      btn.style.cursor = 'default'
    })
  })

  var gal = document.querySelectorAll('.gal-item')
  var lightbox = document.getElementById('lightbox')
  if (gal.length && lightbox) {
    var lbImg = document.getElementById('lbImg')
    var current = 0
    function showAt(i) {
      current = (i + gal.length) % gal.length
      var item = gal[current]
      lbImg.src = item.getAttribute('data-full')
      lbImg.alt = item.getAttribute('data-alt') || ''
    }
    function openLightbox(i) {
      showAt(i)
      lightbox.classList.add('open')
      lightbox.setAttribute('aria-hidden', 'false')
    }
    function closeLightbox() {
      lightbox.classList.remove('open')
      lightbox.setAttribute('aria-hidden', 'true')
      lbImg.src = ''
    }
    gal.forEach(function (item, i) {
      item.addEventListener('click', function () { openLightbox(i) })
    })
    var lbClose = document.getElementById('lbClose')
    var lbPrev = document.getElementById('lbPrev')
    var lbNext = document.getElementById('lbNext')
    lbClose && lbClose.addEventListener('click', closeLightbox)
    lbPrev && lbPrev.addEventListener('click', function () { showAt(current - 1) })
    lbNext && lbNext.addEventListener('click', function () { showAt(current + 1) })
    lightbox.addEventListener('click', function (e) { if (e.target === lightbox) closeLightbox() })
    document.addEventListener('keydown', function (e) {
      if (!lightbox.classList.contains('open')) return
      if (e.key === 'Escape') closeLightbox()
      else if (e.key === 'ArrowLeft') showAt(current - 1)
      else if (e.key === 'ArrowRight') showAt(current + 1)
    })
  }

  function trackClicks(selector, eventName) {
    document.addEventListener('click', function (e) {
      var el = e.target.closest && e.target.closest(selector)
      if (el && window.gtag) window.gtag('event', eventName)
    })
  }
  trackClicks('a[href^="tel:"]', 'phone_call_click')
  trackClicks('a[href^="mailto:"]', 'email_click')

  var markateLoadCount = 0
  function attachMarkateLeadTracking(iframe) {
    iframe.addEventListener('load', function () {
      markateLoadCount++
      if (markateLoadCount === 2 && window.gtag) window.gtag('event', 'generate_lead')
    })
  }
  var existingMarkateIframe = document.getElementById('markate-widget-contact-iframe')
  if (existingMarkateIframe) {
    attachMarkateLeadTracking(existingMarkateIframe)
  } else {
    var markateObserver = new MutationObserver(function () {
      var iframe = document.getElementById('markate-widget-contact-iframe')
      if (iframe) {
        attachMarkateLeadTracking(iframe)
        markateObserver.disconnect()
      }
    })
    markateObserver.observe(document.body, { childList: true, subtree: true })
  }
})()
