// SIGEIA+ - Termos, coleta de dados e cookies (banner + rodapé).
// Medição (Google Analytics): só carrega depois do "Aceitar" no banner
// e nunca na área logada do estudante/responsável.
(function () {
  'use strict';
  var CHAVE = 'sigeia_cookies_escolha';
  var GA_ID = 'G-ZVSKPD01N1';
  var medicaoCarregada = false;

  function escolha() {
    try { return localStorage.getItem(CHAVE); } catch (e) { return null; }
  }
  function salvar(valor) {
    try { localStorage.setItem(CHAVE, valor); } catch (e) {}
  }
  // Área logada: painel do aluno/responsável ou sessão ativa neste navegador.
  function areaLogada() {
    if (/aluno_dashboard/.test(location.pathname)) return true;
    try { return !!sessionStorage.getItem('ded_user'); } catch (e) { return false; }
  }
  function desligarMedicao() {
    window['ga-disable-' + GA_ID] = true;
    document.cookie.split(';').forEach(function (parte) {
      var nome = parte.split('=')[0].trim();
      if (nome.indexOf('_ga') === 0 || nome === '_gid') {
        var host = location.hostname;
        [host, '.' + host].forEach(function (dominio) {
          document.cookie = nome + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; domain=' + dominio;
        });
        document.cookie = nome + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
      }
    });
  }
  function carregarMedicao() {
    if (medicaoCarregada || areaLogada() || escolha() !== 'aceitos') return;
    medicaoCarregada = true;
    window['ga-disable-' + GA_ID] = false;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', GA_ID);
    var script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA_ID;
    document.head.appendChild(script);
  }

  if (escolha() === 'recusados' || areaLogada()) desligarMedicao();
  else carregarMedicao();

  function fecharBanner() {
    var b = document.getElementById('sigeia-cookies-banner');
    if (b) b.remove();
  }
  function mostrarBanner() {
    if (areaLogada()) return;
    fecharBanner();
    var banner = document.createElement('div');
    banner.id = 'sigeia-cookies-banner';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', 'Aviso de cookies');
    banner.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:9990;max-width:720px;margin:0 auto;background:#fff;color:#17233b;border:1px solid #cbd6e6;border-radius:14px;box-shadow:0 10px 32px rgba(12,50,111,.22);padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5';
    banner.innerHTML =
      '<strong style="color:#0C326F">Cookies</strong>' +
      '<p style="margin:6px 0 12px">Usamos cookies necessários para o sistema funcionar e, somente se você aceitar, cookies de medição (Google Analytics) para contar visitas às páginas públicas. A medição nunca é usada na área logada do estudante e do responsável. ' +
      '<a href="/cookies.html" style="color:#0C326F;font-weight:700">Saiba mais</a></p>' +
      '<div style="display:flex;flex-wrap:wrap;gap:10px">' +
      '<button type="button" id="sigeia-cookies-aceitar" style="flex:1;min-width:130px;min-height:44px;border:0;border-radius:10px;background:#0B7A28;color:#fff;font-weight:700;font-size:15px;cursor:pointer">Aceitar</button>' +
      '<button type="button" id="sigeia-cookies-recusar" style="flex:1;min-width:130px;min-height:44px;border:1px solid #0C326F;border-radius:10px;background:#fff;color:#0C326F;font-weight:700;font-size:15px;cursor:pointer">Recusar</button>' +
      '</div>';
    document.body.appendChild(banner);
    document.getElementById('sigeia-cookies-aceitar').addEventListener('click', function () {
      salvar('aceitos'); fecharBanner(); carregarMedicao();
    });
    document.getElementById('sigeia-cookies-recusar').addEventListener('click', function () {
      salvar('recusados'); desligarMedicao(); fecharBanner();
    });
  }

  function rodape() {
    if (document.getElementById('sigeia-rodape-legal')) return;
    var footer = document.createElement('footer');
    footer.id = 'sigeia-rodape-legal';
    footer.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px 18px;justify-content:center;align-items:center;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px';
    footer.innerHTML =
      '<a href="/termos.html" style="color:inherit;font-weight:600">Termos de Serviço e Uso</a>' +
      '<a href="/coleta-de-dados.html" style="color:inherit;font-weight:600">Declaração de Coleta de Dados</a>' +
      '<button type="button" id="sigeia-cookies-reabrir" style="border:0;background:none;padding:0;color:inherit;font:inherit;font-weight:600;text-decoration:underline;cursor:pointer">Cookies</button>';
    document.body.appendChild(footer);
    document.getElementById('sigeia-cookies-reabrir').addEventListener('click', mostrarBanner);
  }

  function iniciar() {
    rodape();
    if (!escolha() && !areaLogada()) mostrarBanner();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
