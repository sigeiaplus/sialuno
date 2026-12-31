// SIALUNO - Acessibilidade: teclado, nomes acessíveis e foco visível.
// Abrange também conteúdo gerado depois (listas, cards e calendários).
(function () {
  'use strict';

  var estilo = document.createElement('style');
  estilo.textContent =
    ':focus-visible{outline:3px solid #B45309;outline-offset:2px;border-radius:4px}' +
    '[role="button"]{cursor:pointer}';
  document.head.appendChild(estilo);

  var NOMES_POR_ID = {
    headerAvatar: 'Abrir meu perfil',
    headerNotif: 'Abrir comunicados',
    notasBusca: 'Buscar disciplina'
  };
  var NOMES_POR_ICONE = {
    'fa-bell': 'Comunicados',
    'fa-chevron-left': 'Mês anterior',
    'fa-chevron-right': 'Próximo mês',
    'fa-arrow-left': 'Voltar',
    'fa-times': 'Fechar',
    'fa-xmark': 'Fechar',
    'fa-eye': 'Mostrar senha',
    'fa-eye-slash': 'Ocultar senha',
    'fa-search': 'Buscar'
  };

  function nomeDoIcone(el) {
    var icone = el.querySelector('i[class*="fa-"], svg');
    if (!icone) return '';
    var classes = (icone.getAttribute('class') || '').split(/\s+/);
    for (var i = 0; i < classes.length; i++) {
      if (NOMES_POR_ICONE[classes[i]]) return NOMES_POR_ICONE[classes[i]];
    }
    return '';
  }

  function temNome(el) {
    return !!(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') ||
      el.getAttribute('title') || (el.textContent || '').trim());
  }

  function darNome(el) {
    if (temNome(el)) return;
    var nome = NOMES_POR_ID[el.id] || nomeDoIcone(el);
    var acao = el.getAttribute('onclick') || '';
    if (!nome && /calMes\(-1\)/.test(acao)) nome = 'Mês anterior';
    if (!nome && /calMes\(1\)/.test(acao)) nome = 'Próximo mês';
    if (!nome && /voltar/.test(acao)) nome = 'Voltar';
    if (!nome && /fechar|close/i.test(acao)) nome = 'Fechar';
    if (!nome && /toggleSenha/.test(acao)) nome = 'Mostrar ou ocultar senha';
    if (nome) el.setAttribute('aria-label', nome);
  }

  function melhorar(raiz) {
    raiz = raiz || document;

    // Ícones são decorativos: o nome vem do texto ou do aria-label.
    raiz.querySelectorAll('i.fas, i.far, i.fab').forEach(function (i) {
      i.setAttribute('aria-hidden', 'true');
    });

    // Clicáveis que não são botão/link: foco por teclado + Enter/Espaço.
    raiz.querySelectorAll('[onclick]').forEach(function (el) {
      var tag = el.tagName;
      if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' ||
          tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'LABEL') return;
      if (el.classList.contains('modal-backdrop') || el.classList.contains('overlay')) return;
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      if (!el.hasAttribute('role')) el.setAttribute('role', 'button');
      darNome(el);
      if (!el.dataset.tecladoAcessivel) {
        el.dataset.tecladoAcessivel = '1';
        el.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
            e.preventDefault();
            el.click();
          }
        });
      }
    });

    // Botões e links só de ícone ganham nome acessível.
    raiz.querySelectorAll('button, a[href]').forEach(darNome);

    // Rótulos ligados ao campo seguinte, quando ainda não ligados.
    raiz.querySelectorAll('label:not([for])').forEach(function (rotulo) {
      var grupo = rotulo.closest('.form-group') || rotulo.parentElement;
      var campo = grupo ? grupo.querySelector('input, select, textarea') : null;
      if (campo && campo.id) rotulo.setAttribute('for', campo.id);
    });

    // Campos sem rótulo ganham nome pelo texto de ajuda.
    raiz.querySelectorAll('input, select, textarea').forEach(function (campo) {
      if (campo.type === 'hidden') return;
      if (campo.getAttribute('aria-label') || campo.getAttribute('aria-labelledby')) return;
      if (campo.id && document.querySelector('label[for="' + campo.id + '"]')) return;
      var nome = NOMES_POR_ID[campo.id] || campo.getAttribute('placeholder') || campo.name || '';
      if (nome) campo.setAttribute('aria-label', nome);
    });
  }

  function iniciar() {
    melhorar(document);
    var agendado = false;
    new MutationObserver(function () {
      if (agendado) return;
      agendado = true;
      setTimeout(function () { agendado = false; melhorar(document); }, 150);
    }).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
