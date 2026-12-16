// ═══════════════════════════════════════════════════════════════
//  ACELERA HUB — Widget CONSOLIDADO (app Scriptable)
//  Lucro líquido do mês: todas as receitas menos todos os gastos.
//  Espelha numerosDoMes() / calcFinanceiro() da aba Financeiro do Hub.
//
//  Lê UMA fonte só: o JSON público que o gerar_dados.py publica. Assessorias,
//  mentorias, custos fixos e lançamentos vêm de lá já agregados — o widget não
//  fala com o Firebase e não guarda credencial nenhuma.
//  Instalação: veja widget/README.md
// ═══════════════════════════════════════════════════════════════

const DATA_URL  = 'https://brunesk.github.io/acelera-hub/data/latest.json';
const PANEL_URL = 'https://brunesk.github.io/acelera-hub/';
const CACHE     = 'acelera-hub-consolidado.json';

const C = {
  bg1:    '#141726',
  bg2:    '#0c0e16',
  text:   '#f7f8fd',
  muted:  '#9aa3bd',
  amber:  '#f5a623',
  green:  '#00e87a',
  red:    '#ff4757',
  blue:   '#4a9eff',
  purple: '#a78bfa',
};

// ── Coleta ─────────────────────────────────────────────────────
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), CACHE);

async function coletar() {
  try {
    const req = new Request(DATA_URL);
    req.timeoutInterval = 12;
    const dados = await req.loadJSON();
    const status = (req.response && req.response.statusCode) || 200;
    if (status >= 400 || !dados || !dados.kpis) throw new Error(`resposta ${status}`);
    fm.writeString(cachePath, JSON.stringify(dados));
    return { dados, offline: false };
  } catch (e) {
    if (fm.fileExists(cachePath)) {
      try { return { dados: JSON.parse(fm.readString(cachePath)), offline: true }; }
      catch (_) {}
    }
    return { dados: null, offline: true };
  }
}

// ── Cálculo (espelha numerosDoMes do index.html) ───────────────
// RECEITA = cursos + mentorias + assessorias + SaaS + receitas avulsas
// CUSTOS  = Meta Ads + custos fixos + gastos avulsos
// LUCRO   = receita − custos
//
// Campo ausente no JSON significa DESCONHECIDO, não zero: entra na lista de
// pendências e aparece como "—", para o widget nunca inventar um número.
function consolidar(dados) {
  const k = dados.kpis || {};
  const faltando = [];

  const campo = (nome, rotulo) => {
    const v = k[nome];
    if (v === undefined || v === null) {
      if (rotulo) faltando.push(rotulo);
      return { valor: 0, ok: false };
    }
    return { valor: Number(v) || 0, ok: true };
  };

  const cursos      = campo('liq');
  const meta        = campo('gasto_meta');
  const mentorias   = campo('mentorias',     'mentorias');
  const assessorias = campo('assessorias',   'assessorias');
  const saas        = campo('saas',          'SaaS');
  const extraRec    = campo('extra_receita', 'receitas avulsas');
  const fixos       = campo('fixos',         'custos fixos');
  const extraDesp   = campo('extra_despesa', 'gastos avulsos');

  const receita = cursos.valor + mentorias.valor + assessorias.valor + saas.valor + extraRec.valor;
  const custos  = meta.valor + fixos.valor + extraDesp.valor;
  const lucro   = receita - custos;

  return {
    mesKey: dados.mes_key,
    cursos, meta, mentorias, assessorias, saas, extraRec, fixos, extraDesp,
    mentoriasQtd: k.mentorias_qtd,
    fixosQtd: k.fixos_qtd,
    receita, custos, lucro,
    margem: receita > 0 ? Math.round((lucro / receita) * 100) : 0,
    faltando,
  };
}

// ── Formatação ─────────────────────────────────────────────────
const sep = i => i.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

function moeda(v, { compacto = false, centavos = false } = {}) {
  const n = Number(v) || 0, sinal = n < 0 ? '-' : '', abs = Math.abs(n);
  if (compacto && abs >= 10000) {
    const mil = abs / 1000;
    return `${sinal}R$ ${mil.toFixed(mil >= 100 ? 0 : 1).replace('.', ',')} mil`;
  }
  if (!centavos) return `${sinal}R$ ${sep(Math.round(abs).toString())}`;
  const [int, dec] = abs.toFixed(2).split('.');
  return `${sinal}R$ ${sep(int)},${dec}`;
}

// Fonte sem dado publicado mostra traço, nunca R$ 0.
const val = (f, opts, negativo) => f.ok ? moeda(negativo ? -f.valor : f.valor, opts) : '—';

const corLucro = v => (Number(v) || 0) >= 0 ? C.green : C.red;

// ── Componentes ────────────────────────────────────────────────
function texto(pai, valor, { cor = C.text, tam = 12, peso = 'regular', opacidade = 1 } = {}) {
  const t = pai.addText(String(valor));
  t.textColor = new Color(cor);
  t.font = peso === 'bold'   ? Font.boldSystemFont(tam)
         : peso === 'medium' ? Font.mediumSystemFont(tam)
         : Font.systemFont(tam);
  t.textOpacity = opacidade;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.6;
  return t;
}

function fundo(w) {
  const g = new LinearGradient();
  g.colors = [new Color(C.bg1), new Color(C.bg2)];
  g.locations = [0, 1];
  w.backgroundGradient = g;
  w.url = PANEL_URL;
}

function cabecalho(w, d, c) {
  const l = w.addStack();
  l.centerAlignContent();
  texto(l, 'CONSOLIDADO', { cor: C.amber, tam: 10, peso: 'bold' });
  l.addSpacer(4);
  texto(l, d.periodo || '', { cor: C.muted, tam: 9 });
  l.addSpacer();
  if (d.offline || c.faltando.length) texto(l, '⚠︎', { cor: C.amber, tam: 9 });
}

function fonte(pai, cor, rotulo, valor, { tam = 11 } = {}) {
  const l = pai.addStack();
  l.centerAlignContent();
  texto(l, '●', { cor, tam: tam - 1 });
  l.addSpacer(5);
  texto(l, rotulo, { cor: C.muted, tam });
  l.addSpacer();
  texto(l, valor, { cor: C.text, tam, peso: 'bold' });
  return l;
}

function linhaValor(pai, rotulo, valor, cor, { tam = 11, peso = 'medium' } = {}) {
  const l = pai.addStack();
  l.centerAlignContent();
  texto(l, rotulo, { cor: C.muted, tam });
  l.addSpacer();
  texto(l, valor, { cor, tam, peso });
  return l;
}

// ── Barra empilhada das fontes de receita ──────────────────────
function barra(fatias, w, h) {
  const dc = new DrawContext();
  dc.size = new Size(w, h);
  dc.opaque = false;
  dc.respectScreenScale = true;

  const total = fatias.reduce((s, f) => s + f.valor, 0);
  dc.setFillColor(new Color(C.muted, 0.16));
  dc.fillRect(new Rect(0, 0, w, h));
  if (total <= 0) return dc.getImage();

  let x = 0;
  fatias.forEach(f => {
    if (f.valor <= 0) return;
    const largura = (f.valor / total) * w;
    dc.setFillColor(new Color(f.cor, 1));
    dc.fillRect(new Rect(x, 0, Math.max(largura - 1.5, 1), h));
    x += largura;
  });
  return dc.getImage();
}

function grafico(w, c, largura, altura) {
  const img = w.addImage(barra([
    { valor: c.cursos.valor,      cor: C.green  },
    { valor: c.mentorias.valor,   cor: C.blue   },
    { valor: c.assessorias.valor, cor: C.purple },
    { valor: c.saas.valor,        cor: C.amber  },
    { valor: c.extraRec.valor,    cor: C.text   },
  ], largura, altura));
  img.imageSize = new Size(largura, altura);
  img.centerAlignImage();
}

// ── Layouts ────────────────────────────────────────────────────
function widgetErro() {
  const w = new ListWidget();
  fundo(w);
  w.addSpacer();
  texto(w, 'CONSOLIDADO', { cor: C.amber, tam: 11, peso: 'bold' });
  w.addSpacer(4);
  texto(w, 'Sem dados', { cor: C.text, tam: 15, peso: 'bold' });
  texto(w, 'Verifique a conexão', { cor: C.muted, tam: 10 });
  w.addSpacer();
  return w;
}

function widgetPequeno(d, c) {
  const w = new ListWidget();
  fundo(w);
  w.setPadding(12, 13, 12, 13);

  cabecalho(w, d, c);
  w.addSpacer(6);

  texto(w, 'LUCRO LÍQUIDO', { cor: C.muted, tam: 9 });
  texto(w, moeda(c.lucro, { compacto: true }), { cor: corLucro(c.lucro), tam: 22, peso: 'bold' });
  texto(w, `margem ${c.margem}%`, { cor: C.muted, tam: 9 });

  w.addSpacer(6);
  grafico(w, c, 128, 7);
  w.addSpacer(6);

  const fat = w.addStack();
  fat.centerAlignContent();
  texto(fat, 'faturou', { cor: C.muted, tam: 9 });
  fat.addSpacer();
  texto(fat, moeda(c.receita, { compacto: true }), { cor: C.text, tam: 10, peso: 'bold' });
  w.addSpacer(2);
  const cst = w.addStack();
  cst.centerAlignContent();
  texto(cst, 'gastou', { cor: C.muted, tam: 9 });
  cst.addSpacer();
  texto(cst, moeda(-c.custos, { compacto: true }), { cor: C.red, tam: 10, peso: 'bold' });

  return w;
}

function widgetMedio(d, c) {
  const w = new ListWidget();
  fundo(w);
  w.setPadding(13, 15, 13, 15);

  cabecalho(w, d, c);
  w.addSpacer(7);

  const corpo = w.addStack();
  corpo.centerAlignContent();

  const esq = corpo.addStack();
  esq.layoutVertically();
  texto(esq, 'LUCRO LÍQUIDO DO MÊS', { cor: C.muted, tam: 9 });
  texto(esq, moeda(c.lucro), { cor: corLucro(c.lucro), tam: 24, peso: 'bold' });
  esq.addSpacer(3);
  const res = esq.addStack();
  res.centerAlignContent();
  texto(res, `margem ${c.margem}% · `, { cor: C.muted, tam: 9 });
  texto(res, moeda(c.receita, { compacto: true }), { cor: C.text, tam: 9, peso: 'bold' });
  texto(res, ' − ', { cor: C.muted, tam: 9 });
  texto(res, moeda(c.custos, { compacto: true }), { cor: C.red, tam: 9, peso: 'bold' });

  corpo.addSpacer();

  const dir = corpo.addStack();
  dir.layoutVertically();
  dir.addSpacer(2);
  fonte(dir, C.green,  'Cursos',      val(c.cursos,      { compacto: true }));
  dir.addSpacer(4);
  fonte(dir, C.blue,   'Mentorias',   val(c.mentorias,   { compacto: true }));
  dir.addSpacer(4);
  fonte(dir, C.purple, 'Assessorias', val(c.assessorias, { compacto: true }));
  if (c.saas.valor > 0 || !c.saas.ok) {
    dir.addSpacer(4);
    fonte(dir, C.amber, 'SaaS', val(c.saas, { compacto: true }));
  }
  if (c.extraRec.valor > 0) {
    dir.addSpacer(4);
    fonte(dir, C.text, 'Avulsos', val(c.extraRec, { compacto: true }));
  }

  w.addSpacer(9);
  grafico(w, c, 290, 8);

  return w;
}

function widgetGrande(d, c) {
  const w = new ListWidget();
  fundo(w);
  w.setPadding(16, 17, 16, 17);

  cabecalho(w, d, c);
  w.addSpacer(10);

  texto(w, 'LUCRO LÍQUIDO DO MÊS — TUDO SOMADO', { cor: C.muted, tam: 10 });
  const topo = w.addStack();
  topo.centerAlignContent();
  texto(topo, moeda(c.lucro, { centavos: true }), { cor: corLucro(c.lucro), tam: 30, peso: 'bold' });
  topo.addSpacer(8);
  texto(topo, `${c.margem}%`, { cor: corLucro(c.lucro), tam: 15, peso: 'bold', opacidade: 0.75 });

  w.addSpacer(12);
  texto(w, 'ENTROU', { cor: C.muted, tam: 9 });
  w.addSpacer(5);
  fonte(w, C.green,  'Cursos — Hotmart', val(c.cursos), { tam: 12 });
  w.addSpacer(5);
  const qtdM = c.mentoriasQtd !== undefined && c.mentoriasQtd !== null ? ` (${c.mentoriasQtd})` : '';
  fonte(w, C.blue,   `Mentorias${qtdM}`, val(c.mentorias), { tam: 12 });
  w.addSpacer(5);
  fonte(w, C.purple, 'Assessorias de Loja', val(c.assessorias), { tam: 12 });
  if (c.saas.valor > 0 || !c.saas.ok) {
    w.addSpacer(5);
    fonte(w, C.amber, 'SaaS — assinaturas', val(c.saas), { tam: 12 });
  }
  if (c.extraRec.valor > 0) {
    w.addSpacer(5);
    fonte(w, C.text, 'Receitas avulsas', val(c.extraRec), { tam: 12 });
  }
  w.addSpacer(6);
  grafico(w, c, 300, 7);
  w.addSpacer(5);
  linhaValor(w, 'Receita total', moeda(c.receita), C.text, { tam: 12, peso: 'bold' });

  w.addSpacer(11);
  texto(w, 'SAIU', { cor: C.muted, tam: 9 });
  w.addSpacer(5);
  linhaValor(w, 'Meta Ads', val(c.meta, {}, true), C.red, { tam: 12 });
  w.addSpacer(5);
  const qtdF = c.fixos.ok && c.fixosQtd !== undefined && c.fixosQtd !== null ? ` (${c.fixosQtd})` : '';
  linhaValor(w, `Custos fixos${qtdF}`, val(c.fixos, {}, true), C.red, { tam: 12 });
  if (c.extraDesp.valor > 0) {
    w.addSpacer(5);
    linhaValor(w, 'Gastos avulsos', val(c.extraDesp, {}, true), C.red, { tam: 12 });
  }
  w.addSpacer(5);
  linhaValor(w, 'Custo total', moeda(-c.custos), C.red, { tam: 12, peso: 'bold' });

  w.addSpacer();
  const rodape = c.faltando.length
    ? `Ainda não publicado: ${c.faltando.join(', ')}`
    : `Atualizado ${d.gerado_em || ''}`;
  texto(w, rodape, { cor: c.faltando.length ? C.amber : C.muted, tam: 8, opacidade: 0.85 });

  return w;
}

// ── Execução ───────────────────────────────────────────────────
const { dados, offline } = await coletar();

let widget;
if (!dados) {
  widget = widgetErro();
} else {
  const c = consolidar(dados);
  dados.offline = offline;
  const familia = config.widgetFamily || 'medium';
  widget = familia === 'small' ? widgetPequeno(dados, c)
         : familia === 'large' || familia === 'extraLarge' ? widgetGrande(dados, c)
         : widgetMedio(dados, c);
}

widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
