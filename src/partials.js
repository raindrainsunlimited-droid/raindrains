import { SITE, NAV, HOURS, SERVICES, AREAS, SOCIAL, CARE_GUIDE_URL } from './data.js'
import { icon, iconFilled } from './icons.js'

export function socialLinks(size = 18, cls = '') {
  return SOCIAL.map((s) => `<a class="${cls}" href="${s.url}" target="_blank" rel="noopener noreferrer" aria-label="Rain Drains on ${s.name}">${iconFilled(s.icon, size)}</a>`).join('')
}

const LOGO_RATIO = 900 / 187
export function logoImg(height = 40, onDark = false) {
  const width = Math.round(height * LOGO_RATIO)
  const src = onDark ? '/img/logo-transparent.png' : '/img/logo.png'
  return `<img src="${src}" alt="Rain Drains" width="${width}" height="${height}" style="height:${height}px;width:auto">`
}

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function head({ title, description, path = '/', image }) {
  const url = SITE.domain + path
  const imgUrl = image ? (image.startsWith('http') ? image : SITE.domain + image) : SITE.domain + '/img/hero-lawn.jpg'
  const safeTitle = escapeAttr(title)
  const safeDescription = escapeAttr(description)
  return `<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${safeTitle}</title>
<meta name="description" content="${safeDescription}">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${safeTitle}">
<meta property="og:description" content="${safeDescription}">
<meta property="og:type" content="website">
<meta property="og:url" content="${url}">
<meta property="og:site_name" content="${SITE.name}">
<meta property="og:image" content="${imgUrl}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${imgUrl}">
<link rel="icon" type="image/svg+xml" href="/raindrainsva-favicon.svg">
<link rel="apple-touch-icon" href="/raindrainsva-favicon.png">
<link rel="icon" type="image/png" sizes="96x96" href="/raindrainsva-favicon-96x96.png">
<link rel="icon" type="image/png" sizes="192x192" href="/raindrainsva-favicon-192x192.png">
<link rel="icon" type="image/png" sizes="512x512" href="/raindrainsva-favicon-512x512.png">
<meta name="google-site-verification" content="hAlc-N_muGrgFons8ufbOZDhNmlflaO32Vm4UJo75Q8" />
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800;900&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/css/style.css">
<!-- Google Tag Manager -->
<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-T3F957HQ');</script>
<!-- End Google Tag Manager -->
<style>.social-links.lg {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px; /* Adjust spacing between icons */
}

.social-links.lg a {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;  /* Creates a clean, clickable touch target */
  height: 36px;
  border-radius: 50%; /* Optional: remove if you don't want circular hover backgrounds */
  color: inherit; /* Inherits text color from header/footer */
  text-decoration: none;
  transition: transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease;
}

.social-links.lg a:hover,
.social-links.lg a:focus-visible {
  transform: translateY(-2px);
  opacity: 0.85;
}

.social-links.lg svg {
  display: block; /* Removes extra bottom baseline whitespace */
  width: 22px;
  height: 22px;
  flex-shrink: 0; /* Prevents icons from squishing on narrow screens */
}
</style>
<!-- CrazyEgg Tracking -->
<script type="text/javascript" src="//script.crazyegg.com/pages/scripts/0022/1041.js" async="async"></script>`
}

export function gtmNoscript() {
  return `<!-- Google Tag Manager (noscript) -->
<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-T3F957HQ" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>
<!-- End Google Tag Manager (noscript) -->`
}

function to24h(t) {
  const m = t.trim().match(/(\d+):(\d+)\s*(AM|PM)/i)
  if (!m) return null
  let h = parseInt(m[1], 10)
  const min = m[2]
  const ap = m[3].toUpperCase()
  if (ap === 'PM' && h !== 12) h += 12
  if (ap === 'AM' && h === 12) h = 0
  return `${String(h).padStart(2, '0')}:${min}`
}

function stripHtml(s) {
  return s.replace(/<[^>]+>/g, '')
}

function businessJsonLd() {
  const openingHoursSpecification = HOURS
    .map(([day, hours]) => {
      const [openStr, closeStr] = hours.split('–').map((x) => x && x.trim())
      const opens = openStr && to24h(openStr)
      const closes = closeStr && to24h(closeStr)
      if (!opens || !closes) return null
      return { '@type': 'OpeningHoursSpecification', dayOfWeek: `https://schema.org/${day}`, opens, closes }
    })
    .filter(Boolean)
  return {
  '@type': 'HomeAndConstructionBusiness',
  'additionalType': 'https://schema.org/GeneralContractor',
  'name': 'Rain Drains',
  'image': 'https://img1.wsimg.com/isteam/ip/3f558a44-eb54-4745-b4e2-579b81e8d6d2/Rain%20Drains%20-%20Final.jpg/:/rs=w:2320,h:1606',
  'description': 'Custom drainage systems, French drains, and yard grading services for residential and commercial properties across southeastern Virginia and northeastern North Carolina.',
  'url': 'https://raindrainsva.com/',
  'telephone': '757-807-0080',
  'priceRange': '$',
  'address': {
    '@type': 'PostalAddress',
    'addressLocality': 'Chesapeake',
    'addressRegion': 'VA',
    'postalCode': '23322',
    'addressCountry': 'US'
  },
  'areaServed': [
    { '@type': 'City', 'name': 'Chesapeake, VA' },
    { '@type': 'City', 'name': 'Virginia Beach, VA' },
    { '@type': 'City', 'name': 'Norfolk, VA' },
    { '@type': 'City', 'name': 'Portsmouth, VA' },
    { '@type': 'City', 'name': 'Hampton, VA' },
    { '@type': 'City', 'name': 'Newport News, VA' },
    { '@type': 'City', 'name': 'Suffolk, VA' },
    { '@type': 'City', 'name': 'Currituck County, NC' },
    { '@type': 'City', 'name': 'Camden County, NC' }
  ],
  'hasOfferCatalog': {
    '@type': 'OfferCatalog',
    'name': 'Drainage & Grading Services',
    'itemListElement': [
      { '@type': 'Offer', 'itemOffered': { '@type': 'Service', 'serviceType': 'Drainage Service', 'name': 'French Drain Installation' } },
      { '@type': 'Offer', 'itemOffered': { '@type': 'Service', 'serviceType': 'Drainage Service', 'name': 'Lawn Drainage' } },
      { '@type': 'Offer', 'itemOffered': { '@type': 'Service', 'serviceType': 'Drainage Service', 'name': 'Downspout Extensions' } },
      { '@type': 'Offer', 'itemOffered': { '@type': 'Service', 'serviceType': 'Drainage Service', 'name': 'Concrete Drains' } },
      { '@type': 'Offer', 'itemOffered': { '@type': 'Service', 'serviceType': 'Grading Service', 'name': 'Grading Services' } },
      { '@type': 'Offer', 'itemOffered': { '@type': 'Service', 'serviceType': 'Drainage Service', 'name': 'Outdoor Sump Pumps' } },
      { '@type': 'Offer', 'itemOffered': { '@type': 'Service', 'serviceType': 'Waterproofing Service', 'name': 'Exterior Waterproofing' } },
      { '@type': 'Offer', 'itemOffered': { '@type': 'Service', 'serviceType': 'Drainage Service', 'name': 'Culvert Pipe Installation' } },
      { '@type': 'Offer', 'itemOffered': { '@type': 'Service', 'serviceType': 'Grading Service', 'name': 'Gravel Driveways' } },
      { '@type': 'Offer', 'itemOffered': { '@type': 'Service', 'serviceType': 'Excavation Service', 'name': 'Trenching Service' } },
      { '@type': 'Offer', 'itemOffered': { '@type': 'Service', 'serviceType': 'Excavation Service', 'name': 'Landscape Excavation' } },
      { '@type': 'Offer', 'itemOffered': { '@type': 'Service', 'serviceType': 'Drainage Service', 'name': 'Pool Liner Protection' } },
      { '@type': 'Offer', 'itemOffered': { '@type': 'Service', 'serviceType': 'Drain Cleaning Service', 'name': 'Hydrojet Cleanout' } }
    ]
  },
  'sameAs': [
    'https://www.facebook.com/RainDrainsLLC',
    'https://www.instagram.com/raindrainsva?igsh=YTJ0eWwxYTFyZWF3',
    'https://www.youtube.com/channel/UC9PVz8xYLHmUYex5pLhV40g',
    'https://www.yelp.com/biz/rain-drains-chesapeake',
    'https://www.google.com/maps?cid=1747587203649334257',
    'https://www.bing.com/maps?ss=id.local_ypid%3A%22YNCE3AFF4B4CE8CB34%22'
  ]
  }
}

export function faqJsonLd(faqs) {
  return {
    '@type': 'FAQPage',
    mainEntity: faqs.map((f) => ({ '@type': 'Question', name: stripHtml(f.q), acceptedAnswer: { '@type': 'Answer', text: stripHtml(f.a) } })),
  }
}

export function articleJsonLd(post, path) {
  return {
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.excerpt,
    image: SITE.domain + post.image.src,
    datePublished: post.date,
    dateModified: post.date,
    url: SITE.domain + path,
    author: { '@type': 'Organization', name: SITE.name, url: SITE.domain + '/' },
    publisher: { '@id': SITE.domain + '/#business' },
    mainEntityOfPage: { '@type': 'WebPage', '@id': SITE.domain + path },
  }
}

export function serviceJsonLd(s, path) {
  return {
    '@type': 'Service',
    name: s.name,
    description: s.short,
    url: SITE.domain + path,
    provider: { '@id': SITE.domain + '/#business' },
    areaServed: AREAS.map((a) => ({ '@type': 'City', name: a.name })),
  }
}

export function breadcrumbJsonLd(items) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({ '@type': 'ListItem', position: i + 1, name: item.name, item: SITE.domain + item.path })),
  }
}


export function personJsonLd() {
  return {
    '@type': 'Person',
    '@id': 'https://raindrainsva.com/about-us-1/#bryson-goforth',
    name: 'Bryson Goforth',
    url: 'https://raindrainsva.com/about-us-1/',
    jobTitle: 'Owner',
    description: 'U.S. Navy veteran with a background in nuclear propulsion. Old Dominion University graduate with a degree in Engineering. NDS Certified Professional Drainage Contractor with over 18 years of experience in the engineering field.',
    worksFor: {
      '@type': 'HomeAndConstructionBusiness',
      '@id': 'https://raindrainsva.com/#business',
      name: 'Rain Drains',
      url: 'https://raindrainsva.com/'
    },
    alumniOf: {
      '@type': 'CollegeOrUniversity',
      name: 'Old Dominion University'
    },
    hasCredential: {
      '@type': 'EducationalOccupationalCredential',
      credentialCategory: 'certification',
      name: 'NDS Certified Professional Drainage Contractor',
      recognizedBy: {
        '@type': 'Organization',
        name: 'NDS'
      }
    }
  }
}

export function aboutPageJsonLd() {
  const businessId = SITE.domain + '/#business'
  const personId = SITE.domain + '/about-us-1/#bryson-goforth'

  return {
    '@type': 'AboutPage',
    '@id': SITE.domain + '/about-us-1/#aboutpage',
    name: 'About Us — Rain Drains',
    url: SITE.domain + '/about-us-1/',
    mainEntity: {
      '@type': 'HomeAndConstructionBusiness',
      '@id': businessId,
      name: 'Rain Drains',
      image: SITE.domain + '/img/logo.png',
      logo: SITE.domain + '/img/logo.png',
      url: SITE.domain + '/',
      telephone: SITE.phone,
      email: SITE.email,
      description: 'Veteran-owned professional drainage design and installation contractor serving Hampton Roads, southeastern Virginia, and northeastern North Carolina.',
      foundingDate: '2019',
      founder: {
        '@type': 'Person',
        '@id': personId,
        name: 'Bryson Goforth',
        url: SITE.domain + '/about-us-1/',
        jobTitle: 'Owner',
        description: 'U.S. Navy veteran with a background in nuclear propulsion. Old Dominion University graduate with a degree in Engineering. NDS Certified Professional Drainage Contractor with over 18 years of experience in the engineering field.',
        worksFor: {
          '@id': businessId
        },
        alumniOf: {
          '@type': 'CollegeOrUniversity',
          name: 'Old Dominion University'
        },
        hasCredential: {
          '@type': 'EducationalOccupationalCredential',
          credentialCategory: 'certification',
          name: 'NDS Certified Professional Drainage Contractor',
          recognizedBy: {
            '@type': 'Organization',
            name: 'NDS'
          }
        }
      },
      hasCredential: [
        {
          '@type': 'EducationalOccupationalCredential',
          credentialCategory: 'license',
          name: 'Virginia Licensed Landscaping Service Contractor',
          identifier: '2705198697',
          recognizedBy: {
            '@type': 'Organization',
            name: 'Commonwealth of Virginia'
          }
        },
        {
          '@type': 'EducationalOccupationalCredential',
          credentialCategory: 'certification',
          name: 'NDS Certified Professional Drainage Contractor',
          recognizedBy: {
            '@type': 'Organization',
            name: 'NDS'
          }
        }
      ],
      address: {
        '@type': 'PostalAddress',
        streetAddress: '505 Wood Nymph Lane',
        addressLocality: 'Chesapeake',
        addressRegion: 'VA',
        postalCode: SITE.postalCode,
        addressCountry: 'US'
      },
      sameAs: [
        'https://www.facebook.com/RainDrainsLLC',
        'https://www.instagram.com/raindrainsva?igsh=YTJ0eWwxYTFyZWF3',
        'https://www.youtube.com/channel/UC9PVz8xYLHmUYex5pLhV40g',
        'https://www.yelp.com/biz/rain-drains-chesapeake',
        'https://www.google.com/maps?cid=1747587203649334257',
        'https://www.bing.com/maps?ss=id.local_ypid%3A%22YNCE3AFF4B4CE8CB34%22',
        'https://www.thumbtack.com/va/chesapeake/landscape-grading-contractors/rain-drains-llc/service/561255466262691845'
      ]
    }
  }
}

export function jsonLd(extra = []) {
  const data = { '@context': 'https://schema.org', '@graph': [businessJsonLd(), ...extra] }
  return `<script type="application/ld+json">${JSON.stringify(data)}</script>`
}

export function header() {
  const links = NAV.map((n) => `<a href="${n.href}">${n.label}</a>`).join('')
  return `<div class="topbar">
  <div class="wrap-wide topbar-in">
    <a class="topbar-phone" href="tel:${SITE.phoneTel}">${iconFilled('phone', 13)} ${SITE.phone}</a>
    <div class="social-links">${socialLinks(16)}</div>
  </div>
</div>
<header class="nav">
  <div class="wrap-wide nav-in">
    <a href="/" class="nav-logo" aria-label="${SITE.name} home">${logoImg(40)}</a>
    <nav class="nav-links" aria-label="Main">${links}</nav>
    <div class="nav-cta">
      <a class="nav-phone desktop-only" href="tel:${SITE.phoneTel}">${iconFilled('phone')} ${SITE.phone}</a>
      <a class="btn btn-primary desktop-only" href="/contact-1/">Free Estimate</a>
      <button class="burger" id="burger" aria-label="Open menu" aria-expanded="false"><span></span><span></span><span></span></button>
    </div>
  </div>
</header>
<div class="drawer" id="drawer" role="dialog" aria-modal="true" aria-label="Menu">
  <div class="drawer-top">${logoImg(32, true)}<button class="drawer-close" id="drawerClose" aria-label="Close menu">&times;</button></div>
  ${links}
  <a class="btn btn-primary btn-lg" href="tel:${SITE.phoneTel}">Call ${SITE.phone}</a>
  <div class="social-links drawer-social">${socialLinks(20)}</div>
</div>`
}

export function quoteForm() {
  return `<div class="form-card">
    <h3>Get Your Free Estimate</h3>
    <p class="sub">Tell us what is happening and we will come take a look. No obligation.</p>
    <div id="markate-widget-contact"></div>
    <script>(function () {
      function loadMarkateWidget() {
        var s = document.createElement('script')
        s.type = 'text/javascript'
        s.async = true
        var u = ('https:' == document.location.protocol ? 'https://' : 'http://') + 'www.markate.com/public/widget/contact/js'
        var t = Math.random() * 10000000000000000
        s.src = u + '?id=0b44f8bf20c7002c4de1e97412db9aca:70944:82a413a6&ref=' + encodeURIComponent(window.location.href) + '&t=' + t
        var w = document.getElementById('markate-widget-contact')
        w.parentNode.insertBefore(s, w)
      }
      if (window.attachEvent) { window.attachEvent('onload', loadMarkateWidget) } else { window.addEventListener('load', loadMarkateWidget, false) }
    })();</script>
  </div>`
}

export function footer() {
  const svcLinks = SERVICES.slice(0, 7).map((s) => `<a href="/${s.slug}/">${s.name}</a>`).join('')
  const areaLinks = AREAS.slice(0, 7).map((a) => `<a href="/${a.slug}/">${a.name}</a>`).join('')
  const hours = HOURS.map(([d, h]) => `<div class="foot-hours"><span>${d}</span><span>${h}</span></div>`).join('')
  return `<footer class="foot">
  <div class="wrap">
    <div class="foot-grid">
      <div class="foot-brand">
        <div class="foot-logo">${logoImg(36, true)}</div>
        <p>Professional drainage design and installation across southeastern Virginia and northeastern North Carolina. Veteran owned and operated.</p>
        <p><a href="tel:${SITE.phoneTel}" style="color:#fff;font-weight:800;font-size:18px;padding:0">${SITE.phone}</a></p>
        <p><a href="mailto:${SITE.email}" style="padding:0">${SITE.email}</a></p>
        <p><a href="${CARE_GUIDE_URL}" download style="padding:0;display:inline-flex;align-items:center;gap:6px">${icon('document', 15)} Download Care Guide (PDF)</a></p>
        <h4 style="margin:20px 0 12px">Follow Us</h4>
        <div class="social-links lg">${socialLinks(22)}</div>
      </div>
      <div>
        <h4>Services</h4>
        ${svcLinks}
        <a href="/services-1/" style="color:var(--blue);font-weight:800">View all →</a>
      </div>
      <div>
        <h4>Service Areas</h4>
        ${areaLinks}
        <a href="/service-areas/" style="color:var(--blue);font-weight:800">View all →</a>
      </div>
      <div>
        <h4>Hours</h4>
        ${hours}
      </div>
    </div>
    <div class="foot-bottom">
      <div>© ${SITE.year} ${SITE.name}. All rights reserved.</div>
      <div class="lic"><span>VA Contractors License 2705198697</span><span>NDS Certified</span><span>Fully Insured</span><span><a href="/sitemap/" style="margin:0;padding:0;">Sitemap</a></span></div>
    </div>
  </div>
</footer>
<a class="btn btn-green float-cta" href="/contact-1/">Get a Free Estimate</a>
<a class="callbar" href="tel:${SITE.phoneTel}">📞 Call Now — ${SITE.phone}</a>`
}

export function youtubeFacade({ id, label, thumbAlt }) {
  return `<button type="button" class="yt-facade" data-yt-id="${id}" aria-label="Play video${label ? ': ' + label : ''}">
  <img src="https://i.ytimg.com/vi/${id}/maxresdefault.jpg" alt="${thumbAlt || 'Video thumbnail'}" loading="lazy" width="1280" height="720">
  <span class="yt-facade-play">${icon('youtube', 34)}</span>
</button>`
}

export function pageScripts() {
  return `<script src="/js/main.js" defer></script>`
}

export function ctaSection(heading = 'Ready to keep your property dry?', sub = 'Free on-site estimate. No obligation. Most jobs done in a single day.') {
  return `<section class="cta">
  <div class="wrap">
    <h2>${heading}</h2>
    <p>${sub}</p>
    <div class="btns">
      <a class="btn btn-green btn-lg" href="/contact-1/">Get a Free Estimate</a>
      <a class="btn btn-ghost btn-lg" href="tel:${SITE.phoneTel}">Call ${SITE.phone}</a>
    </div>
  </div>
</section>`
}

export function pageHero({ eyebrow, title, lead, tight = false }) {
  return `<section class="pagehero ${tight ? 'tight' : ''}">
  <div class="wrap">
    <span class="eyebrow eyebrow-onnavy">${eyebrow}</span>
    <h1>${title}</h1>
    ${lead ? `<p class="lead">${lead}</p>` : ''}
  </div>
</section>`
}

export function layout({ title, description, path, bodyClass = '', content, image, jsonLdExtra = [] }) {
  return `<!doctype html>
<html lang="en">
<head>
${head({ title, description, path, image })}
${jsonLd(jsonLdExtra)}
</head>
<body class="${bodyClass}">
${gtmNoscript()}
${header()}
<main>
${content}
</main>
${footer()}
${pageScripts()}
</body>
</html>`
}
