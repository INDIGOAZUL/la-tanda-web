// Phase 0: Load helpers + iOS PWA prompt (i18n removed — platform uses Spanish)
(function(){
  var scripts = [
    'js/helpers/locale-helpers.js?v=1.0',
    'js/helpers/fetch-retry.js?v=1.0',
    'js/helpers/ios-pwa-prompt.js?v=1.0',
    'js/helpers/error-i18n-interceptor.js?v=1.0'
  ];
  scripts.forEach(function(s){
    var e = document.createElement('script');
    e.src = s;
    e.async = false;
    document.head.appendChild(e);
  });
})();
/* [nav v2 F1] DEFAULT-ON for everyone (outward-facing): nav v2 renders unless opted out.
   ESCAPE HATCH: ?nav=off (or ?nav=v1) persists ltn_nav='off' => legacy nav, and sticks
   across navigations (per-user revert). ?nav=v2 forces on. No flag + no pref => nav v2.
   GLOBAL REVERT: set `var a=true`->false, catch `a=true`->false, and `s!=='off'`->`s==='v2'`. */
(function(){var a=true;try{var q=new URLSearchParams(location.search).get('nav');var s=localStorage.getItem('ltn_nav');if(q==='v2'){try{localStorage.setItem('ltn_nav','v2');}catch(e){}a=true;}else if(q==='off'||q==='v1'){try{localStorage.setItem('ltn_nav','off');}catch(e){}a=false;}else{a=(s!=='off');}}catch(e){a=true;}window.__ltnNavV2=a;})();
window._safeSetItem=function(e,t){try{localStorage.setItem(e,t)}catch(e){}},window._safeGetItem=function(e){try{return localStorage.getItem(e)}catch(e){return null}},window._scrollLockY=0,window.lockBodyScroll=function(){window._scrollLockY=window.scrollY,document.body.style.position="fixed",document.body.style.top="-"+window._scrollLockY+"px",document.body.style.width="100%",document.body.style.overflow="hidden"},window.unlockBodyScroll=function(){document.body.style.position="",document.body.style.top="",document.body.style.width="",document.body.style.overflow="",window.scrollTo(0,window._scrollLockY)},window.visualViewport&&window.visualViewport.addEventListener("resize",function(){var e=window.innerHeight-window.visualViewport.height,t=e>150,n=document.querySelector(".mobile-bottom-nav"),o=document.querySelector(".mobile-fab");n&&(n.style.display=t?"none":""),o&&(o.style.display=t?"none":""),document.documentElement.style.setProperty("--keyboard-height",Math.max(0,e)+"px")}),function(){var e=location.pathname.split("/").pop()||"index.html";-1===["help-center.html","contact.html","explorar.html","ltd-token-economics.html","invitaciones.html","perfil.html"].indexOf(e)&&location.pathname.indexOf("/perfil/")!==0&&(window._safeGetItem("auth_token")||window._safeGetItem("authToken")||(window._safeSetItem("redirect_after_auth",location.href),location.replace("auth-enhanced.html")))}();const LaTandaComponentLoader={cache:new Map,loaded:new Set,headerModulesLoaded:!1,sidebarModulesLoaded:!1,footerLoaded:!1,mobileCSSLoaded:!1,async load(e,t){const n=document.getElementById(t);if(!n)return!1;try{let t;if(this.cache.has(e))t=this.cache.get(e);else{const n=await fetch(e);if(!n.ok)throw new Error("HTTP "+n.status);t=await n.text(),this.cache.set(e,t)}return n.innerHTML=t.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,""),this.loaded.add(e),!0}catch(e){return!1}},loadScript:async e=>new Promise((t,n)=>{const o=document.querySelectorAll("script");for(let n=0;n<o.length;n++){if((o[n].src||"").includes(e.replace("js/","/js/")))return void t()}const a=document.createElement("script");a.src=e+"?v=31.3",a.onload=()=>setTimeout(t,50),a.onerror=n,document.head.appendChild(a)}),loadCSS:async e=>new Promise(t=>{const n=document.querySelectorAll("link[rel='stylesheet']");for(let o=0;o<n.length;o++)if(n[o].href.includes(e))return void t();const o=document.createElement("link");o.rel="stylesheet",o.href=e+"?v=30.5",o.onload=t,o.onerror=t,document.head.appendChild(o)}),async loadMobileCSS(){if(this.mobileCSSLoaded)return;const e=["css/mobile-notification-fix.css"];for(const t of e)await this.loadCSS(t);this.mobileCSSLoaded=!0},async loadHeaderModules(){if(this.headerModulesLoaded)return;const e=["js/core/api-client.js","js/core/event-bus.js","js/core/cache.js","js/header/sync.js","js/header/ui.js","js/header/events.js","js/header/dropdown.js","js/header/index.js"];for(const t of e)try{await this.loadScript(t)}catch(e){}await new Promise(e=>setTimeout(e,100)),this.headerModulesLoaded=!0},async loadSidebarModules(){if(this.sidebarModulesLoaded)return;await this.loadCSS("css/sidebar.css");const e=["js/sidebar/ui.js","js/sidebar/navigation.js","js/sidebar/events.js","js/sidebar/index.js"];for(const t of e)try{await this.loadScript(t)}catch(e){}await new Promise(e=>setTimeout(e,100)),this.sidebarModulesLoaded=!0},async loadHeader(e){e=e||"global-header",await this.loadMobileCSS();if(!await this.load("components/header.html?v=31.2",e))return!1;await this.loadHeaderModules();let t=0;for(;!window.HeaderDropdown&&t<20;)await new Promise(e=>setTimeout(e,50)),t++;return window.LaTandaHeader&&!window.LaTandaHeader.initialized&&window.LaTandaHeader.init(),document.dispatchEvent(new CustomEvent("headerLoaded")),!0},async loadSidebar(e){e=e||"global-sidebar";if(window.__ltnNavV2)return!1;if(document.getElementById(e)){if(!await this.load("components/sidebar.html?v=31.1",e))return!1}else try{const e=await fetch("components/sidebar.html?v=31.1");if(!e.ok)throw new Error("HTTP "+e.status);const t=await e.text();document.body.insertAdjacentHTML("afterbegin",t)}catch(e){return!1}await this.loadSidebarModules();let t=0;for(;!window.SidebarUI&&t<20;)await new Promise(e=>setTimeout(e,50)),t++;return window.LaTandaSidebar&&!window.LaTandaSidebar.initialized&&window.LaTandaSidebar.init(),document.dispatchEvent(new CustomEvent("sidebarLoaded")),!0},async loadFooter(e){if(this.footerLoaded)return!0;e=e||"latanda-footer",await this.loadCSS("css/footer.css");if(document.getElementById(e)){if(!await this.load("components/footer.html?v=30.4",e))return!1}else try{const e=await fetch("components/footer.html?v=30.4");if(!e.ok)throw new Error("HTTP "+e.status);const t=await e.text();document.body.insertAdjacentHTML("beforeend",t)}catch(e){return!1}return this.footerLoaded=!0,document.dispatchEvent(new CustomEvent("footerLoaded")),!0},async loadAll(e,t,n){await Promise.all([this.loadHeader(e),this.loadSidebar(t),this.loadFooter(n)])},isLoaded(e){return this.loaded.has(e)},clearCache(){this.cache.clear()}};document.addEventListener("DOMContentLoaded",function(){!function(){var e=document.head,t=document.querySelector('meta[name="viewport"]');t&&-1===t.content.indexOf("viewport-fit")&&(t.content=t.content+", viewport-fit=cover");[["mobile-web-app-capable","yes"],["apple-mobile-web-app-status-bar-style","black-translucent"],["apple-mobile-web-app-title","La Tanda"]].forEach(function(t){if(!document.querySelector('meta[name="'+t[0]+'"]')){var n=document.createElement("meta");n.name=t[0],n.content=t[1],e.appendChild(n)}})}(),/iPad|iPhone|iPod/.test(navigator.userAgent)&&(document.querySelectorAll('input[type="number"]').forEach(function(e){e.setAttribute("inputmode","1"===e.step?"numeric":"decimal")}),document.querySelectorAll('input[type="search"], input[name*="search"], input[placeholder*="Buscar"]').forEach(function(e){e.hasAttribute("enterkeyhint")||e.setAttribute("enterkeyhint","search")}),document.querySelectorAll('input[type="password"]').forEach(function(e){e.hasAttribute("enterkeyhint")||e.setAttribute("enterkeyhint","done")}),new MutationObserver(function(e){e.forEach(function(e){e.addedNodes.forEach(function(e){1===e.nodeType&&(e.querySelectorAll?e.querySelectorAll('input[type="number"]'):[]).forEach(function(e){e.hasAttribute("inputmode")||e.setAttribute("inputmode","1"===e.step?"numeric":"decimal")})})})}).observe(document.body,{childList:!0,subtree:!0})),function(){var e=null;function t(){e||((e=document.createElement("div")).id="lt-offline-banner",e.style.cssText="position:fixed;top:0;left:0;right:0;z-index:99999;background:#ef4444;color:#fff;text-align:center;padding:8px 16px;font-size:13px;font-weight:600;font-family:inherit;transition:transform 0.3s;",e.textContent="Sin conexion — mostrando datos guardados",document.body.appendChild(e))}window.addEventListener("offline",t),window.addEventListener("online",function(){e&&(e.style.transform="translateY(-100%)",setTimeout(function(){e&&(e.remove(),e=null)},300))}),navigator.onLine||t()}(),LaTandaComponentLoader.loadCSS("css/design-tokens.css"),LaTandaComponentLoader.loadCSS("css/components.css");const e=document.getElementById("global-header"),t=document.getElementById("global-sidebar"),n=document.getElementById("latanda-footer"),o=t||document.body.hasAttribute("data-sidebar"),a=n||document.body.hasAttribute("data-footer");e&&LaTandaComponentLoader.loadHeader(),o&&LaTandaComponentLoader.loadSidebar(),a&&LaTandaComponentLoader.loadFooter()}),window.LaTandaHeaderLoader=LaTandaComponentLoader,window.LaTandaComponentLoader=LaTandaComponentLoader,LaTandaComponentLoader.loadOnboarding=async function(){if(!this.onboardingLoaded)try{await this.loadCSS("css/onboarding.css"),await this.loadScript("js/onboarding/onboarding-system.js"),this.onboardingLoaded=!0}catch(e){}},function(){const e="/"===window.location.pathname||"/index.html"===window.location.pathname||window.location.pathname.endsWith("/index.html"),t=window.location.pathname.includes("auth");e||t||document.addEventListener("DOMContentLoaded",function(){setTimeout(function(){LaTandaComponentLoader.loadOnboarding()},2e3)})}(),LaTandaComponentLoader.loadPopupManager=async function(){if(!this.popupManagerLoaded)try{await this.loadCSS("css/popup-manager.css"),await this.loadScript("js/popup-manager.js"),this.popupManagerLoaded=!0}catch(e){}},document.addEventListener("DOMContentLoaded",function(){setTimeout(function(){LaTandaComponentLoader.loadPopupManager()},100)}),LaTandaComponentLoader.loadErrorHandler=async function(){if(!this.errorHandlerLoaded)try{await this.loadScript("js/global-error-handler.js"),this.errorHandlerLoaded=!0}catch(e){}},document.addEventListener("DOMContentLoaded",function(){LaTandaComponentLoader.loadErrorHandler()}),LaTandaComponentLoader.loadGlobalSearch=async function(){if(!this.globalSearchLoaded)try{await this.loadScript("js/global-search.js"),this.globalSearchLoaded=!0}catch(e){}},document.addEventListener("DOMContentLoaded",function(){LaTandaComponentLoader.loadGlobalSearch()}),LaTandaComponentLoader.loadNotificationBridge=async function(){if(!this.notificationBridgeLoaded)try{await this.loadScript("js/notification-bridge.js"),this.notificationBridgeLoaded=!0}catch(e){}},function(){var e=LaTandaComponentLoader.loadPopupManager;LaTandaComponentLoader.loadPopupManager=async function(){await e.call(this),await this.loadNotificationBridge(),function(){if((localStorage.getItem("auth_token")||localStorage.getItem("authToken"))&&!window.NotificationCenter&&!document.querySelector('script[src*="notification-center.js"]')){var e=document.createElement("link");e.rel="stylesheet",e.href="css/components/notification-center.css?v=3.7",document.head.appendChild(e);var t=document.createElement("script");t.src="js/components/notification-center.js?v=4.7",document.body.appendChild(t)}}()}}(),LaTandaComponentLoader.loadLoadingStates=async function(){if(!this.loadingStatesLoaded)try{await this.loadCSS("css/loading-states.css"),this.loadingStatesLoaded=!0}catch(e){}},document.addEventListener("DOMContentLoaded",function(){LaTandaComponentLoader.loadLoadingStates()}),LaTandaComponentLoader.loadLoadingHelpers=async function(){if(!this.loadingHelpersLoaded)try{await this.loadScript("js/loading-helpers.js"),this.loadingHelpersLoaded=!0}catch(e){}},function(){var e=LaTandaComponentLoader.loadLoadingStates;LaTandaComponentLoader.loadLoadingStates=async function(){await e.call(this),await this.loadLoadingHelpers()}}(),LaTandaComponentLoader.loadMobileResponsiveFixes=async function(){if(!this.mobileResponsiveLoaded)try{await this.loadCSS("css/mobile-responsive-fixes.css"),this.mobileResponsiveLoaded=!0}catch(e){}},document.addEventListener("DOMContentLoaded",function(){LaTandaComponentLoader.loadMobileResponsiveFixes()}),LaTandaComponentLoader.loadAccessibility=async function(){if(!this.accessibilityLoaded)try{await this.loadScript("js/accessibility-enhancements.js"),this.accessibilityLoaded=!0}catch(e){}},document.addEventListener("DOMContentLoaded",function(){setTimeout(function(){LaTandaComponentLoader.loadAccessibility()},3e3)}),LaTandaComponentLoader.loadInvitationCards=async function(){try{await this.loadCSS("css/invitation-cards.css"),await this.loadScript("js/invitation-card-generator.js?v=lot20261019")}catch(e){}},LaTandaComponentLoader.loadExpandedTurns=async function(){try{await this.loadScript("js/expanded-turns.js")}catch(e){}},function(){var e=window._emailVerifySystem={modalOpen:!1,bannerShown:!1,pendingRetry:null},t=document.createElement("style");function n(e,t){fetch("/api/auth/send-verification",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:e})}).then(function(e){return e.json()}).then(function(e){t(null,e)}).catch(function(e){t(e)})}function o(){if(!e.modalOpen){e.modalOpen=!0;var t=function(){try{return JSON.parse(localStorage.getItem("latanda_user")||"{}").email||""}catch(e){return""}}(),o=document.createElement("div");o.className="ev-overlay",o.id="evOverlay",o.innerHTML='<div class="ev-modal"><h2>Verifica tu correo</h2><p>Ingresa el codigo de 6 digitos enviado a:</p><div class="ev-email">'+(t?function(e){if(!e)return"";var t=e.split("@");return t[0].length<=2?e:t[0].substring(0,2)+"***@"+t[1]}(t):"")+'</div><div class="ev-code-row"><input class="ev-code-input" type="text" maxlength="1" inputmode="numeric" data-idx="0"><input class="ev-code-input" type="text" maxlength="1" inputmode="numeric" data-idx="1"><input class="ev-code-input" type="text" maxlength="1" inputmode="numeric" data-idx="2"><input class="ev-code-input" type="text" maxlength="1" inputmode="numeric" data-idx="3"><input class="ev-code-input" type="text" maxlength="1" inputmode="numeric" data-idx="4"><input class="ev-code-input" type="text" maxlength="1" inputmode="numeric" data-idx="5"></div><button class="ev-btn ev-btn-primary" id="evVerifyBtn">Verificar Codigo</button><div class="ev-timer" id="evTimer"></div><div class="ev-msg" id="evMsg"></div><div class="ev-resend"><span>No recibiste el codigo? </span><button id="evResendBtn">Reenviar</button></div></div>',document.body.appendChild(o),t&&n(t,function(e){e&&s("error","Error al enviar codigo")});var a=300,i=document.getElementById("evTimer"),d=setInterval(function(){a--;var e=Math.floor(a/60),t=a%60;i.textContent="Codigo expira en "+e+":"+(t<10?"0":"")+t,a<=0&&(clearInterval(d),i.textContent="Codigo expirado")},1e3),r=o.querySelectorAll(".ev-code-input");r.forEach(function(e,t){e.addEventListener("input",function(e){if(/^\d*$/.test(e.target.value)){if(1===e.target.value.length&&t<5&&r[t+1].focus(),5===t&&1===e.target.value.length){var n=!0;r.forEach(function(e){e.value||(n=!1)}),n&&c()}}else e.target.value=""}),e.addEventListener("keydown",function(e){"Backspace"===e.key&&!e.target.value&&t>0&&r[t-1].focus()}),e.addEventListener("paste",function(e){e.preventDefault();var t=(e.clipboardData.getData("text")||"").replace(/\D/g,"").split("").slice(0,6);t.forEach(function(e,t){r[t]&&(r[t].value=e)}),t.length>0&&r[Math.min(t.length,6)-1].focus()})}),window.innerWidth>768&&r[0].focus(),document.getElementById("evVerifyBtn").addEventListener("click",c),document.getElementById("evResendBtn").addEventListener("click",function(){t&&(n(t,function(e){e?s("error","Error al reenviar"):s("success","Codigo reenviado")}),a=300)})}function s(e,t){var n=document.getElementById("evMsg");n.className="ev-msg "+e,n.textContent=t}function c(){var n,o=(n="",r.forEach(function(e){n+=e.value}),n);if(6===o.length){var a=document.getElementById("evVerifyBtn");a.disabled=!0,a.textContent="Verificando...",function(e,t,n){fetch("/api/auth/verify-email",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:e,code:t})}).then(function(e){return e.json()}).then(function(e){n(null,e)}).catch(function(e){n(e)})}(t,o,function(t,n){if(t||!n||!n.success)return a.disabled=!1,a.textContent="Verificar Codigo",void s("error",n&&n.data&&n.data.error&&n.data.error.message||"Codigo invalido o expirado");s("success","Correo verificado correctamente"),n.data&&n.data.auth_token&&localStorage.setItem("auth_token",n.data.auth_token),n.data&&n.data.user&&localStorage.setItem("latanda_user",JSON.stringify(n.data.user));var o=document.getElementById("evBanner");o&&o.remove(),clearInterval(d),setTimeout(function(){!function(){var t=document.getElementById("evOverlay");t&&t.remove();e.modalOpen=!1}(),location.reload()},1200)})}else s("error","Ingresa los 6 digitos")}}t.textContent=[".ev-banner{position:fixed;top:0;left:0;right:0;z-index:10000;background:linear-gradient(135deg,#b45309,#d97706);color:#fff;padding:10px 20px;display:flex;align-items:center;justify-content:center;gap:12px;font-size:0.9rem;box-shadow:0 2px 12px rgba(0,0,0,0.3)}",".ev-banner button{background:#fff;color:#b45309;border:none;padding:6px 16px;border-radius:6px;font-weight:600;cursor:pointer;font-size:0.85rem}",".ev-banner button:hover{background:#fef3c7}",".ev-banner .ev-close{background:none;color:#fff;font-size:1.2rem;padding:4px 8px;opacity:0.7}",".ev-banner .ev-close:hover{opacity:1}",".ev-overlay{position:fixed;inset:0;z-index:10001;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;backdrop-filter:blur(4px)}",".ev-modal{background:#1e293b;border:1px solid rgba(0,255,255,0.2);border-radius:16px;padding:32px;max-width:420px;width:90%;text-align:center;box-shadow:0 8px 32px rgba(0,0,0,0.5)}",".ev-modal h2{color:#f8fafc;font-size:1.3rem;margin:0 0 8px}",".ev-modal p{color:#94a3b8;font-size:0.9rem;margin:0 0 6px}",".ev-modal .ev-email{color:#00FFFF;font-size:0.95rem;margin-bottom:20px}",".ev-code-row{display:flex;gap:8px;justify-content:center;margin:20px 0}",".ev-code-input{width:46px;height:54px;text-align:center;font-size:1.4rem;font-weight:700;border:2px solid #334155;border-radius:10px;background:#0f172a;color:#f8fafc;outline:none;transition:border-color 0.2s}",".ev-code-input:focus{border-color:#00FFFF}",".ev-btn{width:100%;padding:12px;border:none;border-radius:10px;font-size:1rem;font-weight:600;cursor:pointer;margin-top:12px;transition:opacity 0.2s}",".ev-btn:disabled{opacity:0.5;cursor:not-allowed}",".ev-btn-primary{background:linear-gradient(135deg,#00FFFF,#00b4d8);color:#0f172a}",".ev-btn-primary:hover:not(:disabled){opacity:0.9}",".ev-resend{color:#94a3b8;font-size:0.85rem;margin-top:16px}",".ev-resend button{background:none;border:none;color:#00FFFF;cursor:pointer;font-size:0.85rem}",".ev-resend button:hover{text-decoration:underline}",".ev-msg{padding:8px 12px;border-radius:8px;font-size:0.85rem;margin-top:12px;display:none}",".ev-msg.error{display:block;background:rgba(239,68,68,0.15);color:#f87171;border:1px solid rgba(239,68,68,0.3)}",".ev-msg.success{display:block;background:rgba(34,197,94,0.15);color:#4ade80;border:1px solid rgba(34,197,94,0.3)}",".ev-timer{color:#64748b;font-size:0.8rem;margin-top:8px}"].join("\n"),document.head.appendChild(t),e.openModal=o;var a=window.fetch;window.fetch=function(){return a.apply(this,arguments).then(function(e){403===e.status&&e.clone().json().then(function(e){"EMAIL_NOT_VERIFIED"===(e&&e.data&&e.data.error&&e.data.error.details&&e.data.error.details.code)&&o()}).catch(function(){});return e})},document.addEventListener("DOMContentLoaded",function(){setTimeout(function(){(function(){try{return!1===JSON.parse(localStorage.getItem("latanda_user")||"{}").email_verified}catch(e){return!1}})()&&function(){if(!e.bannerShown&&!document.getElementById("evBanner")){e.bannerShown=!0;var t=document.createElement("div");t.className="ev-banner",t.id="evBanner",t.innerHTML='<i class="fas fa-exclamation-triangle"></i><span>Verifica tu correo para acceder a todas las funciones</span><button onclick="window._emailVerifySystem.openModal()">Verificar ahora</button><button class="ev-close" onclick="this.parentElement.remove()">&times;</button>',document.body.prepend(t),document.body.style.paddingTop=t.offsetHeight+"px",t.style.position="fixed"}}()},1e3)})}(),LaTandaComponentLoader.loadHubModules=async function(){if(!this.hubModulesLoaded)try{await this.loadCSS("css/hub/hub-sections.css"),await this.loadCSS("css/hub/mia-assistant.css"),await this.loadCSS("css/hub/social-feed.css?v=14.6");const e=["js/hub/hub-api-connector.js","js/hub/contextual-alerts.js","js/hub/insights-engine.js","js/hub/module-cards.js","js/hub/mia-assistant.js","js/hub/social-feed.js?v=14.4"];for(const t of e)await this.loadScript(t);this.hubModulesLoaded=!0}catch(e){}},function(){function e(){var e=document.getElementById("moreMenuDropdown"),t=document.getElementById("navMoreBtn");e&&(e.classList.add("show"),t&&t.setAttribute("aria-expanded","true"))}function t(){var e=document.getElementById("moreMenuDropdown"),t=document.getElementById("navMoreBtn");e&&e.classList.remove("show"),t&&t.setAttribute("aria-expanded","false")}function n(){var e=document.getElementById("moreMenuDropdown");return e&&e.classList.contains("show")}document.addEventListener("click",function(o){if(o.target.closest("#navMoreBtn"))return o.preventDefault(),o.stopPropagation(),void(n()?t():e());(o.target.closest("#moreMenuDropdown .more-menu-item")||n())&&t()}),document.addEventListener("keydown",function(e){"Escape"===e.key&&t()}),document.addEventListener("click",function(e){e.target.closest("[data-action='logout']")&&(e.preventDefault(),(function(){try{if("function"==typeof handleLogout)handleLogout()}catch(_e){}try{var _t=localStorage.getItem("auth_token")||localStorage.getItem("authToken")||localStorage.getItem("latanda_auth_token");if(_t&&window.fetch)fetch("/api/auth/logout",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+_t},keepalive:!0}).catch(function(){})}catch(_e){}try{localStorage.removeItem("auth_token")}catch(_e){}try{localStorage.removeItem("authToken")}catch(_e){}try{localStorage.removeItem("latanda_auth_token")}catch(_e){}try{localStorage.removeItem("latanda_user")}catch(_e){}try{localStorage.removeItem("latanda_ltd")}catch(_e){}try{sessionStorage.clear()}catch(_e){}
window.location.href="auth-enhanced.html"})())}),window.toggleMoreMenu=function(){n()?t():e()},window.closeMoreMenu=t}();
// Mobile Drawer Auto-Injection v3 — unified drawer + nav + scroll-hide for ALL pages
LaTandaComponentLoader.loadMobileDrawer = async function() {
    if (window.__ltnNavV2) return; // [nav v2 F0] unified nav owns drawer + bottom-nav
    if (this.mobileDrawerLoaded) return;
    var path = location.pathname;
    if (path.includes('auth') || path === '/' || path.endsWith('index.html')) return;

    await this.loadCSS('css/mobile-drawer.css');
    await this.loadCSS('css/edge-swipe.css');

    // Inject drawer HTML if not already present
    if (!document.getElementById('mobileDrawer')) {
        var drawerHTML = '<div class="mobile-drawer-overlay" id="mobileDrawerOverlay" data-action="drawer-close"></div>'
        + '<aside class="mobile-drawer" id="mobileDrawer">'
        +   '<div class="mobile-drawer-header">'
        +     '<div class="mobile-drawer-brand">'
        +       '<div class="mobile-drawer-logo"><img loading="lazy" src="images/latanda-icon.png" alt="La Tanda" class="logo-fallback"></div>'
        +       '<span class="mobile-drawer-title"><span translate="no">La Tanda</span></span>'
        +     '</div>'
        +     '<button class="mobile-drawer-close" data-action="drawer-close"><i class="fas fa-times"></i></button>'
        +   '</div>'
        +   '<div class="mobile-drawer-user" id="mobileDrawerUser">'
        +     '<div class="mobile-drawer-avatar" id="mobileDrawerAvatar"><i class="fas fa-user"></i></div>'
        +     '<div class="mobile-drawer-user-info">'
        +       '<div class="mobile-drawer-user-name" id="mobileDrawerUserName">Usuario</div>'
        +       '<div class="mobile-drawer-user-handle" id="mobileDrawerUserHandle" style="display:none;"></div>'
        +     '</div>'
        +   '</div>'
        +   '<div class="mobile-drawer-stats">'
        +     '<div class="mobile-drawer-stat"><span class="mobile-drawer-stat-value" id="mobileDrawerFollowing">0</span><span class="mobile-drawer-stat-label">Siguiendo</span></div>'
        +     '<div class="mobile-drawer-stat"><span class="mobile-drawer-stat-value" id="mobileDrawerFollowers">0</span><span class="mobile-drawer-stat-label">Seguidores</span></div>'
        +   '</div>'
        +   '<nav class="mobile-drawer-nav">'
        +     '<a href="perfil.html" class="mobile-drawer-item" id="drawerProfileLink"><i class="fas fa-user"></i><span>Perfil</span></a>'
        +     '<a href="my-wallet.html" class="mobile-drawer-item"><i class="fas fa-wallet"></i><span>Wallet</span></a>'
        +     '<a href="/groups-advanced-system.html" class="mobile-drawer-item"><i class="fas fa-users"></i><span>Mis Tandas</span></a>'
        +     '<a href="/marketplace-social.html" class="mobile-drawer-item"><i class="fas fa-store"></i><span>Mercado</span></a>'
        +     '<a href="/mensajes.html" class="mobile-drawer-item"><i class="fas fa-envelope"></i><span>Mensajes</span></a>'
        +     '<div class="mobile-drawer-divider"></div>'
        +     '<div class="mobile-drawer-section-label">Herramientas</div>'
        +     '<a href="#" class="mobile-drawer-item mia-trigger" data-action="drawer-mia"><i class="fas fa-robot" style="color:#00FFFF;"></i><span><span translate="no">MIA</span> Assistant</span></a>'
        +     '<div class="mobile-drawer-divider"></div>'
        +     '<a href="/mi-perfil.html" class="mobile-drawer-item"><i class="fas fa-cog"></i><span>Configuracion</span></a>'
        +     '<a href="/help-center.html" class="mobile-drawer-item"><i class="fas fa-question-circle"></i><span>Ayuda</span></a>'
        +   '</nav>'
        +   '<div class="mobile-drawer-divider"></div>'
        +   '<div class="mobile-drawer-section-label">Tu Resumen</div>'
        +   '<div class="mobile-drawer-quick-stats" id="mobileDrawerQuickStats">'
        +     '<div class="drawer-stat-card"><div class="drawer-stat-icon" style="background:linear-gradient(135deg,#00FFFF,#00E5E5);"><i class="fas fa-coins"></i></div><div class="drawer-stat-info"><div class="drawer-stat-label">Balance</div><div class="drawer-stat-value" id="drawerBalance" translate="no">0.00 LTD</div></div></div>'
        +     '<div class="drawer-stat-card"><div class="drawer-stat-icon" style="background:linear-gradient(135deg,#22d55e,#16a34a);"><i class="fas fa-users"></i></div><div class="drawer-stat-info"><div class="drawer-stat-label">Tandas Activas</div><div class="drawer-stat-value" id="drawerTandas">0</div></div></div>'
        +     '<div class="drawer-stat-card"><div class="drawer-stat-icon" style="background:linear-gradient(135deg,#fbbf24,#f59e0b);"><i class="fas fa-store"></i></div><div class="drawer-stat-info"><div class="drawer-stat-label">Productos</div><div class="drawer-stat-value" id="drawerProducts">0</div></div></div>'
        +     '<div class="drawer-stat-card"><div class="drawer-stat-icon" style="background:linear-gradient(135deg,#8b5cf6,#7c3aed);"><i class="fas fa-chart-line"></i></div><div class="drawer-stat-info"><div class="drawer-stat-label">Tu Progreso</div><div class="drawer-stat-value" id="drawerProgress">0%</div></div></div>'
        +   '</div>'
        +   '<div class="mobile-drawer-footer">'
        +     '<button class="mobile-drawer-logout" data-action="drawer-logout"><i class="fas fa-sign-out-alt"></i><span>Cerrar Sesion</span></button>'
        +   '</div>'
        + '</aside>';

        document.body.insertAdjacentHTML('afterbegin', drawerHTML);
        await this.loadScript('js/mobile-drawer.js');
        await this.loadScript('js/edge-swipe.js');
    }

    // === Standardize bottom nav on ALL pages (including inline ones) ===
    var bottomNav = document.getElementById('mobileBottomNav');
    // Marketplace has its own bottom nav (mp-bottom-nav), hide global one
    if (bottomNav && path.includes('marketplace-social')) {
        bottomNav.style.display = 'none';
        bottomNav = null;
    }
    if (bottomNav) {
        var currentPage = (path.split('/').pop() || 'home-dashboard.html').replace('.html', '');
        var isActive = function(page) {
            return currentPage === page || currentPage.indexOf(page) === 0 ? ' active' : '';
        };
        var hasRightSidebar = !!document.getElementById('rightSidebar');

        // Standard 5-item nav: Mas | Inicio | Mercado | Mi Negocio | Perfil (or Widgets)
        var navHTML = '<button class="mobile-nav-item" data-action="toggle-left-drawer" aria-label="Abrir menu">'
            + '<i class="fas fa-ellipsis-h"></i><span>Mas</span></button>'
            + '<a href="/home-dashboard.html" class="mobile-nav-item' + isActive('home-dashboard') + '">'
            + '<i class="fas fa-home"></i><span>Inicio</span></a>'
            + '<a href="/marketplace-social.html" class="mobile-nav-item' + isActive('marketplace-social') + '">'
            + '<i class="fas fa-store"></i><span>Mercado</span></a>'
            + '<a href="/marketplace-social.html#mi-tienda" class="mobile-nav-item' + isActive('mi-negocio') + '" data-action="goto-mi-tienda">'
            + '<i class="fas fa-shopping-bag"></i><span>Mi Negocio</span></a>';

        if (hasRightSidebar) {
            navHTML += '<button class="mobile-nav-item" data-action="toggle-right-drawer" aria-label="Abrir widgets">'
                + '<i class="fas fa-th-large"></i><span>Widgets</span></button>';
        } else {
            navHTML += '<a href="/mi-perfil.html" class="mobile-nav-item' + isActive('mi-perfil') + '">'
                + '<i class="fas fa-user"></i><span>Perfil</span></a>';
        }

        bottomNav.innerHTML = navHTML;
        bottomNav.style.removeProperty('display');
    }

    // === Scroll-hide: hide bottom nav + FAB on scroll down, show on scroll up ===
    if (!window._scrollHideWired) {
        window._scrollHideWired = true;
        // Inject CSS for transitions
        var style = document.createElement('style');
        style.textContent = '.mobile-bottom-nav{transition:transform 0.3s ease}.mobile-bottom-nav.nav-hidden{transform:translateY(100%)}'
            + '.mobile-fab{transition:transform 0.3s ease,opacity 0.3s ease}.mobile-fab.fab-hidden{transform:translateY(calc(100% + 20px));opacity:0}';
        document.head.appendChild(style);

        var lastY = 0, threshold = 8, ticking = false;
        window.addEventListener('scroll', function() {
            if (ticking) return;
            ticking = true;
            requestAnimationFrame(function() {
                var y = window.scrollY || window.pageYOffset || 0;
                var nav = document.getElementById('mobileBottomNav') || document.querySelector('.mp-bottom-nav');
                var fab = document.getElementById('mobileFab') || document.querySelector('.exp-sell-fab');
                var header = document.getElementById('mainHeader');
                if (y < 60) {
                    if (nav) nav.classList.remove('nav-hidden');
                    if (fab) fab.classList.remove('fab-hidden');
                    if (header) header.classList.remove('header-hidden');
                } else if (y > lastY + threshold) {
                    if (nav) nav.classList.add('nav-hidden');
                    if (fab) fab.classList.add('fab-hidden');
                    if (header) header.classList.add('header-hidden');
                } else if (y < lastY - threshold) {
                    if (nav) nav.classList.remove('nav-hidden');
                    if (fab) fab.classList.remove('fab-hidden');
                    if (header) header.classList.remove('header-hidden');
                }
                lastY = y;
                ticking = false;
            });
        }, { passive: true });
    }

    // === Wire drawer + nav actions ===
    if (!window._drawerActionsWired) {
        window._drawerActionsWired = true;
        document.addEventListener('click', function(e) {
            var target = e.target.closest('[data-action]');
            if (!target) return;
            var act = target.getAttribute('data-action');

            // goto-mi-tienda — always handled here.
            // Destino = el Resumen canonico del dashboard de tienda. Mi Negocio se
            // consolido ahi (marketplace-social.html#mi-tienda aterriza en el
            // Resumen); mi-negocio.html quedo como redirect liviano a ese mismo
            // destino para bookmarks/enlaces viejos.
            if (act === 'goto-mi-tienda') {
                e.preventDefault();
                window.location.href = '/marketplace-social.html#mi-tienda';
                return;
            }

            if (act === 'toggle-left-drawer') {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (window.EdgeSwipe && window.EdgeSwipe.leftSidebar) {
                    window.EdgeSwipe.toggleLeft();
                } else if (window.MobileDrawer) {
                    window.MobileDrawer.toggle();
                }
            } else if (act === 'toggle-right-drawer') {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (window.EdgeSwipe) window.EdgeSwipe.toggleRight();
            } else if (act === 'drawer-close' && window.MobileDrawer) {
                window.MobileDrawer.close();
            } else if (act === 'drawer-logout' && window.MobileDrawer) {
                window.MobileDrawer.logout();
            } else if (act === 'drawer-mia') {
                e.preventDefault();
                if (window.MobileDrawer) window.MobileDrawer.close();
                if (window.MIAAssistant) window.MIAAssistant.toggle();
            }
        }, true); // useCapture=true to fire BEFORE inline handlers
    }

    this.mobileDrawerLoaded = true;
};

document.addEventListener('DOMContentLoaded', function() {
    setTimeout(function() {
        LaTandaComponentLoader.loadMobileDrawer();
    }, 500);
});

// Mensajes inbox unread badge — GET /api/inbox -> data.total_unread. Honest: hidden if 0, no badge on error/unauth. Throttled 60s.
(function(){
    var THROTTLE_MS = 60000;
    function getToken(){ try { return localStorage.getItem('auth_token') || localStorage.getItem('authToken'); } catch(e){ return null; } }
    function setBadge(n){
        var b = document.getElementById('msgBadge');
        if (!b) return;
        // CSS .lt-badge:not(:empty){display:flex} shows it; empty text hides it.
        b.textContent = (n && n > 0) ? (n > 99 ? '99+' : String(n)) : '';
    }
    function refresh(){
        var t = getToken();
        if (!t) return; // not logged in -> no badge
        // paint cached value instantly, only refetch past throttle
        var now = Date.now(), last = 0;
        try {
            last = parseInt(sessionStorage.getItem('lt_inbox_badge_ts') || '0', 10) || 0;
            var cached = sessionStorage.getItem('lt_inbox_badge_val');
            if (cached !== null) setBadge(parseInt(cached, 10) || 0);
        } catch(e){}
        if (now - last < THROTTLE_MS) return;
        try { sessionStorage.setItem('lt_inbox_badge_ts', String(now)); } catch(e){}
        fetch('/api/inbox', { headers: { 'Authorization': 'Bearer ' + t } })
            .then(function(r){ return r.ok ? r.json() : null; })
            .then(function(res){
                if (!res || res.success === false || !res.data) return; // honest: don't invent on bad payload
                var n = (typeof res.data.total_unread === 'number') ? res.data.total_unread : null;
                if (n === null) return;
                try { sessionStorage.setItem('lt_inbox_badge_val', String(n)); } catch(e){}
                setBadge(n);
            })
            .catch(function(){ /* honest: leave badge untouched on network error */ });
    }
    document.addEventListener('headerLoaded', function(){ setTimeout(refresh, 300); });
    // header may already be in the DOM before this listener attaches
    if (document.getElementById('msgBadge')) setTimeout(refresh, 300);
})();

/* [nav v2 F0] load the unified nav data + render ONLY behind the flag (no-op otherwise).
   Direct ordered injection (no dependency on loadScript's dedup/timing). */
LaTandaComponentLoader.loadNavV2 = function(){
    if (this.navV2Loaded) return; this.navV2Loaded = true;
    var ver = '?v=navv2-20261019lot';
    // async=false => dynamically-inserted scripts execute in insertion order
    // (nav-items before nav-render). Both requested now; no fragile onload chain.
    function add(src){ var s=document.createElement('script'); s.src=src+ver; s.async=false; s.onerror=function(){}; document.head.appendChild(s); }
    add('js/nav/nav-items.js');
    add('js/nav/nav-render.js');
};
if (window.__ltnNavV2) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function(){ LaTandaComponentLoader.loadNavV2(); });
    else LaTandaComponentLoader.loadNavV2();
}

// === Light/dark theme toggle (#84) ===
(function () {
    // Only pages that load dashboard-layout.css have light theme styles
    if (!document.querySelector('link[href*="dashboard-layout.css"]')) return;

    function isLight() {
        return document.documentElement.getAttribute('data-theme') === 'light';
    }

    function paint(btn) {
        var light = isLight();
        btn.setAttribute('aria-pressed', light ? 'true' : 'false');
        btn.firstChild.className = 'fas ' + (light ? 'fa-moon' : 'fa-sun');
        btn.lastChild.textContent = light ? 'Tema oscuro' : 'Tema claro';
    }

    function createButton(className) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'theme-toggle ' + className;
        btn.setAttribute('data-action', 'toggle-theme');
        btn.appendChild(document.createElement('i')).setAttribute('aria-hidden', 'true');
        btn.appendChild(document.createElement('span'));
        paint(btn);
        return btn;
    }

    function mount() {
        // Nav v2 (rail and drawer): above the account footer
        document.querySelectorAll('.ltn-nav > .ltn-foot').forEach(function (foot) {
            if (!foot.parentNode.querySelector('.theme-toggle')) {
                foot.parentNode.insertBefore(createButton('theme-toggle-v2'), foot);
            }
        });
        // Legacy nav (?nav=off): below the "Mas" dropdown, and in the mobile drawer
        var more = document.getElementById('navMoreBtn');
        if (more && !more.parentNode.querySelector('.theme-toggle')) {
            more.parentNode.insertBefore(createButton('nav-menu-item'), more.nextSibling);
        }
        var drawer = document.querySelector('.mobile-drawer-nav');
        if (drawer && !drawer.querySelector('.theme-toggle')) {
            drawer.appendChild(createButton('mobile-drawer-item'));
        }
    }

    document.addEventListener('click', function (e) {
        if (!e.target.closest('[data-action="toggle-theme"]')) return;
        var light = !isLight();
        if (light) document.documentElement.setAttribute('data-theme', 'light');
        else document.documentElement.removeAttribute('data-theme');
        window._safeSetItem('theme_preference', light ? 'light' : 'dark');
        document.querySelectorAll('.theme-toggle').forEach(paint);
    });

    function start() {
        mount();
        // The nav is injected asynchronously
        new MutationObserver(mount).observe(document.body, { childList: true, subtree: true });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
