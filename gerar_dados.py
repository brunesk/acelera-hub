"""
Gera data/latest.json e data/YYYY-MM.json (um por mês, desde Jan/2025)
com dados do Meta + Hotmart + SaaS + Firebase (assessorias, mentorias, custos).
Roda via GitHub Actions (workflow_dispatch ou cron).
"""
import urllib.request, urllib.parse, json, os, calendar, sys
from datetime import datetime, timezone, timedelta
from collections import defaultdict

AD_ACCOUNT = 'act_913802749957339'   # Ferrack Store (conta principal)
ADSET_ID   = '120253420414220339'

# Contas de anúncios somadas no gasto do curso (aba "Vendas Curso").
# "desde": a Robotics Guide também tem anúncios do negócio de robótica, então só conta
# a partir da data em que o Acelera Shopee começou a rodar nela (evita somar gasto alheio ao curso).
CONTAS_META = [
    {'id': AD_ACCOUNT,              'nome': 'Ferrack Store', 'desde': None},
    {'id': 'act_1020327977000359',  'nome': 'Robotics Guide', 'desde': '2026-10-15'},
]
BRT        = timezone(timedelta(hours=-3))

# Receita de plataformas externas (Green etc.) que não aparecem no Hotmart
# Formato: 'YYYY-MM': {'liq': valor, 'fonte': 'nome'}
RECEITA_EXTERNA = {
    '2025-09': {'liq': 1030.49, 'fonte': 'Green'},
    '2025-10': {'liq': 7834.00, 'fonte': 'Green'},
    '2025-11': {'liq': 1283.30, 'fonte': 'Green'},  # início do mês, antes de migrar para Hotmart
}

def env(k):
    v = os.environ.get(k, '')
    if not v:
        sys.exit(f'❌ Variável de ambiente {k} não definida.')
    return v

# ── Hotmart ────────────────────────────────────────────────────
def hotmart_token(basic):
    req = urllib.request.Request(
        'https://api-sec-vlc.hotmart.com/security/oauth/token?grant_type=client_credentials',
        method='POST', headers={'Authorization': basic}
    )
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())['access_token']

def hotmart_all(token, start_ms, end_ms):
    items, page_token = [], None
    while True:
        params = {'max_results': 500, 'start_date': start_ms, 'end_date': end_ms}
        if page_token: params['page_token'] = page_token
        url = 'https://developers.hotmart.com/payments/api/v1/sales/history?' + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers={'Authorization': f'Bearer {token}'})
        with urllib.request.urlopen(req) as r: data = json.loads(r.read())
        batch = data.get('items', [])
        items.extend(batch)
        print(f'  HM página: {len(batch)} itens (total {len(items)})')
        page_token = data.get('page_info', {}).get('next_page_token')
        if not page_token: break
    return items

# ── Meta ───────────────────────────────────────────────────────
def meta_daily_conta(token, conta, since, until):
    """Insights diários de UMA conta. Retorna lista (pode ser vazia) ou None se a API falhar."""
    if conta['desde'] and conta['desde'] > since:
        since = conta['desde']
    if since > until:
        return []
    params = {
        'access_token': token, 'level': 'account', 'time_increment': '1',
        'time_range': json.dumps({'since': since, 'until': until}), 'limit': 500,
        'fields': 'date_start,spend,impressions,clicks,ctr,cpm,actions,action_values'
    }
    results = []
    url = f"https://graph.facebook.com/v19.0/{conta['id']}/insights?" + urllib.parse.urlencode(params)
    try:
        while url:
            with urllib.request.urlopen(url) as r:
                data = json.loads(r.read())
            results.extend(data.get('data', []))
            url = data.get('paging', {}).get('next')
        return results
    except urllib.error.HTTPError as e:
        err = json.loads(e.read().decode())
        print(f"⚠️ Meta API indisponível ({conta['nome']}): {err.get('error',{}).get('message','erro desconhecido')}")
        return None

def meta_daily(token, since, until):
    """Soma o gasto diário de todas as contas em CONTAS_META.
    Se QUALQUER conta falhar, retorna None: o main preserva o último JSON bom em vez de gravar
    um total que esqueceu uma das contas."""
    por_dia = {}
    for conta in CONTAS_META:
        linhas = meta_daily_conta(token, conta, since, until)
        if linhas is None:
            return None
        for d in linhas:
            dk = d['date_start']
            acc = por_dia.setdefault(dk, {'date_start': dk, 'spend': 0.0, 'actions': [], 'por_conta': {}})
            gasto = float(d.get('spend', 0))
            acc['spend'] += gasto
            acc['actions'].extend(d.get('actions', []))
            acc['por_conta'][conta['nome']] = round(gasto, 2)
    return [por_dia[k] for k in sorted(por_dia)]

def meta_ads(token, since, until):
    url = f'https://graph.facebook.com/v19.0/{ADSET_ID}/ads?fields=id,name,status&access_token={token}&limit=100'
    try:
        with urllib.request.urlopen(url) as r: ads = json.loads(r.read()).get('data', [])
    except: return []
    results = []
    for ad in ads:
        params = urllib.parse.urlencode({
            'access_token': token,
            'time_range': json.dumps({'since': since, 'until': until}),
            'fields': 'spend,impressions,clicks,ctr,cpm,actions,action_values'
        })
        try:
            with urllib.request.urlopen(f'https://graph.facebook.com/v19.0/{ad["id"]}/insights?{params}') as r:
                ins = json.loads(r.read()).get('data', [])
        except: ins = []
        if ins:
            d = ins[0]
            spend = float(d.get('spend', 0))
            purchases = next((int(a['value']) for a in d.get('actions', []) if a['action_type'] == 'purchase'), 0)
            revenue   = next((float(a['value']) for a in d.get('action_values', []) if a['action_type'] == 'purchase'), 0)
            if spend > 0:
                results.append({
                    'nome': ad['name'], 'status': ad['status'],
                    'gasto': round(spend, 2), 'impressoes': int(d.get('impressions', 0)),
                    'ctr': round(float(d.get('ctr', 0)), 2), 'cpm': round(float(d.get('cpm', 0)), 2),
                    'compras': purchases, 'receita_meta': round(revenue, 2),
                    'roas': round(revenue / spend, 2) if spend > 0 else 0,
                    'cpa': round(spend / purchases, 2) if purchases > 0 else 0,
                })
    return sorted(results, key=lambda x: x['gasto'], reverse=True)

# ── SaaS (Firestore do projeto shopee-relatorio) ───────────────
# As licenças ficam em outro projeto Firebase, com regras restritas ao admin.
# Aqui entramos com uma conta de serviço, que passa por cima das regras.
# Publicamos SÓ o total por mês — nunca e-mail de assinante.
SAAS_PROJECT = 'shopee-relatorio'
TAXA_MP_SAAS = 0.0499   # ~4,99% do Mercado Pago; espelha o index.html

def _gcp_token(sa, scope):
    """Troca o JWT assinado pela conta de serviço por um access_token."""
    import jwt   # PyJWT, instalado no workflow
    agora = int(datetime.now(timezone.utc).timestamp())
    assertion = jwt.encode({
        'iss':   sa['client_email'],
        'scope': scope,
        'aud':   'https://oauth2.googleapis.com/token',
        'iat':   agora,
        'exp':   agora + 3600,
    }, sa['private_key'], algorithm='RS256')
    body = urllib.parse.urlencode({
        'grant_type': 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        'assertion':  assertion,
    }).encode()
    req = urllib.request.Request('https://oauth2.googleapis.com/token', data=body, method='POST')
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())['access_token']

def _campo(fields, nome):
    """Desembrulha o valor tipado que o Firestore REST devolve."""
    v = (fields or {}).get(nome) or {}
    if 'stringValue'    in v: return v['stringValue']
    if 'timestampValue' in v: return v['timestampValue']
    if 'doubleValue'    in v: return float(v['doubleValue'])
    if 'integerValue'   in v: return float(v['integerValue'])
    return None

def _ts(valor):
    """Timestamp do Firestore -> datetime em BRT. Corta nanossegundos."""
    if not valor: return None
    t = valor.replace('Z', '+00:00')
    if '.' in t:
        inteiro, resto = t.split('.', 1)
        frac = ''.join(c for c in resto if c.isdigit())[:6]
        fuso = resto[len(''.join(c for c in resto if c.isdigit())):] or '+00:00'
        t = f'{inteiro}.{frac}{fuso}'
    return datetime.fromisoformat(t).astimezone(BRT)

def saas_por_mes():
    """{'YYYY-MM': liquido}. None quando não há credencial ou a leitura falha."""
    bruto = os.environ.get('FIREBASE_SA_JSON', '').strip()
    if not bruto:
        print('⚠️ FIREBASE_SA_JSON não definido: SaaS fica de fora (valor já publicado é mantido).')
        return None
    try:
        sa = json.loads(bruto)
        token = _gcp_token(sa, 'https://www.googleapis.com/auth/datastore')
        url_base = (f'https://firestore.googleapis.com/v1/projects/{SAAS_PROJECT}'
                    f'/databases/(default)/documents/licencas')
        por_mes, page_token, lidas = defaultdict(float), None, 0
        while True:
            params = {'pageSize': 300}
            if page_token: params['pageToken'] = page_token
            req = urllib.request.Request(url_base + '?' + urllib.parse.urlencode(params),
                                         headers={'Authorization': f'Bearer {token}'})
            with urllib.request.urlopen(req, timeout=40) as r:
                data = json.loads(r.read())
            for doc in data.get('documents', []):
                f      = doc.get('fields', {})
                email  = doc.get('name', '').rsplit('/', 1)[-1]
                status = _campo(f, 'status') or ''
                valor  = _campo(f, 'valor') or 0
                pago   = _ts(_campo(f, 'pagoEm'))
                lidas += 1
                # Mesmas regras do Hub (saasConta): sem canceladas, sem valor
                # zerado, sem compra de teste. Conta no mês do pagamento.
                if status == 'cancelada' or valor <= 0 or '+test' in email.lower():
                    continue
                if not pago:
                    continue
                por_mes[pago.strftime('%Y-%m')] += valor * (1 - TAXA_MP_SAAS)
            page_token = data.get('nextPageToken')
            if not page_token: break
        print(f'💳 SaaS: {lidas} licenças lidas · {len(por_mes)} meses com receita')
        return {k: round(v, 2) for k, v in por_mes.items()}
    except Exception as e:
        print(f'⚠️ SaaS indisponível ({type(e).__name__}: {e}): mantendo o valor já publicado.')
        return None

def saas_publicado(mk):
    """Valor de SaaS já gravado em data/<mk>.json, para não regredir numa falha."""
    try:
        with open(f'data/{mk}.json', encoding='utf-8') as f:
            return json.load(f)['kpis'].get('saas')
    except Exception:
        return None

# ── Realtime Database (assessorias, mentorias, custos) ─────────
# As regras do banco liberam /slots e /config para qualquer um, mas
# /assessorias e /financeiro só para a equipe autenticada. Por isso lemos
# aqui, com conta de serviço, e publicamos SÓ totais — nunca nome de loja,
# descrição de lançamento ou qualquer dado de pessoa.
DB_URL     = 'https://mentorias-bruno-default-rtdb.firebaseio.com'
DB_SCOPES  = ('https://www.googleapis.com/auth/firebase.database'
              ' https://www.googleapis.com/auth/userinfo.email')
DB_CAMINHOS = ('assessorias', 'slots', 'config', 'financeiro/fixos', 'financeiro/lancamentos')

def _db_get(caminho, token):
    url = f'{DB_URL}/{caminho}.json?access_token={urllib.parse.quote(token)}'
    with urllib.request.urlopen(url, timeout=40) as r:
        return json.loads(r.read()) or {}

def _num(v):
    try:    return float(v)
    except (TypeError, ValueError): return 0.0

def dados_rtdb():
    """Agregados por mês vindos do Firebase. None se não der para ler."""
    bruto = os.environ.get('FIREBASE_DB_SA_JSON', '').strip()
    if not bruto:
        print('⚠️ FIREBASE_DB_SA_JSON não definido: assessorias/mentorias/custos '
              'ficam de fora (valores já publicados são mantidos).')
        return None
    try:
        sa = json.loads(bruto)
        token = _gcp_token(sa, DB_SCOPES)
        raw = {c: _db_get(c, token) for c in DB_CAMINHOS}

        # Assessorias: pagamentos registrados, por mês.
        assess = defaultdict(float)
        for a in (raw['assessorias'] or {}).values():
            for mk, pg in ((a or {}).get('pagamentos') or {}).items():
                assess[mk] += _num((pg or {}).get('valor'))

        # Mentorias: slots já ocupados no mês x preço configurado.
        preco = _num((raw['config'] or {}).get('preco'))
        ment_qtd = defaultdict(int)
        for sl in (raw['slots'] or {}).values():
            data = (sl or {}).get('data')
            if isinstance(data, str) and not (sl or {}).get('disponivel'):
                ment_qtd[data[:7]] += 1

        # Custos fixos: todos os itens cadastrados valem para todo mês.
        itens_fixos = list((raw['financeiro/fixos'] or {}).values())
        fixos = sum(_num((f or {}).get('valor')) for f in itens_fixos)

        # Lançamentos avulsos, por tipo e por mês da data.
        avulsos = {'receita': defaultdict(float), 'despesa': defaultdict(float)}
        for l in (raw['financeiro/lancamentos'] or {}).values():
            tipo = (l or {}).get('tipo')
            data = str((l or {}).get('data') or '')
            if tipo in avulsos and len(data) >= 7:
                avulsos[tipo][data[:7]] += _num(l.get('valor'))

        print(f'🏪 RTDB: {len(raw["assessorias"] or {})} assessorias · '
              f'{sum(ment_qtd.values())} mentorias ocupadas · '
              f'{len(itens_fixos)} custos fixos (R${fixos:.2f}/mês)')
        return {
            'assess': dict(assess), 'ment_qtd': dict(ment_qtd), 'preco': preco,
            'fixos': round(fixos, 2), 'fixos_qtd': len(itens_fixos),
            'extra_rec': dict(avulsos['receita']), 'extra_desp': dict(avulsos['despesa']),
        }
    except Exception as e:
        print(f'⚠️ RTDB indisponível ({type(e).__name__}: {e}): mantendo os valores já publicados.')
        return None

def campo_publicado(mk, nome):
    """Campo já gravado em data/<mk>.json, para não regredir numa falha."""
    try:
        with open(f'data/{mk}.json', encoding='utf-8') as f:
            return json.load(f)['kpis'].get(nome)
    except Exception:
        return None

# ── Main ───────────────────────────────────────────────────────
meta_token    = env('META_ACCESS_TOKEN')
hotmart_basic = env('HOTMART_BASIC')

now       = datetime.now(BRT)
today     = now.replace(hour=0, minute=0, second=0, microsecond=0)
yesterday = today - timedelta(days=1)
curr_key  = today.strftime('%Y-%m')
m_start   = today.replace(day=1)

print('🔑 Buscando token Hotmart...')
hm_token = hotmart_token(hotmart_basic)

# Busca desde Jan/2025 até agora para ter histórico completo
hist_start = datetime(2025, 1, 1, tzinfo=BRT)
hist_start_ms = int(hist_start.timestamp() * 1000)
hist_end_ms   = int(now.timestamp() * 1000)

print(f'📦 Buscando vendas Hotmart ({hist_start.strftime("%d/%m/%Y")} → hoje)...')
hm_all = hotmart_all(hm_token, hist_start_ms, hist_end_ms)

# Agrupa por dia e por mês
hm_dia = defaultdict(lambda: {'v': 0, 'bruto': 0.0, 'liq': 0.0})
hm_mes = defaultdict(lambda: {'v': 0, 'bruto': 0.0, 'liq': 0.0})

for item in hm_all:
    p = item['purchase']
    if p['status'] not in ('COMPLETE', 'APPROVED'): continue
    ts  = p['approved_date']
    dt  = datetime.fromtimestamp(ts / 1000, BRT)
    mk  = dt.strftime('%Y-%m')
    dk  = dt.strftime('%Y-%m-%d')
    price = float(p['price']['value'])
    fee   = float(p.get('hotmart_fee', {}).get('total', 0))
    liq   = price - fee

    hm_mes[mk]['v']     += 1
    hm_mes[mk]['bruto'] += price
    hm_mes[mk]['liq']   += liq
    hm_dia[dk]['v']     += 1
    hm_dia[dk]['bruto'] += price
    hm_dia[dk]['liq']   += liq

# Meta: histórico completo em uma chamada só (paginada), incluindo hoje (parcial)
print('📊 Buscando Meta (Jan/2025 → hoje)...')
until_str = today.strftime('%Y-%m-%d')
meta_raw = meta_daily(meta_token, '2025-01-01', until_str)
if meta_raw is None:
    print('🛑 Meta indisponível (token provavelmente expirado). Mantendo os dados '
          'já salvos sem alteração para não corromper o histórico. '
          'Renove o secret META_ACCESS_TOKEN e rode a atualização de novo.')
    sys.exit(0)   # sai com sucesso: sem email de falha, sem sobrescrever data/
print(f'  Meta: {len(meta_raw)} dias')

meta_dia = {}
meta_mes = defaultdict(lambda: {'gasto': 0.0, 'compras_pixel': 0})
for d in meta_raw:
    dk = d['date_start']
    spend = float(d.get('spend', 0))
    # soma as compras de todas as contas (com mais de uma conta há várias ações "purchase" no dia)
    purchases = sum(int(a['value']) for a in d.get('actions', []) if a['action_type'] == 'purchase')
    meta_dia[dk] = {'gasto': spend, 'compras_pixel': purchases, 'por_conta': d.get('por_conta', {})}
    meta_mes[dk[:7]]['gasto'] += spend
    meta_mes[dk[:7]]['compras_pixel'] += purchases

print('💳 Buscando SaaS (Firestore)...')
saas_mes = saas_por_mes()

print('🏪 Buscando assessorias/mentorias/custos (Realtime Database)...')
rtdb = dados_rtdb()

def extras_do_mes(mk):
    """Agregados do mês: os recém-lidos ou, se a leitura falhou, os publicados."""
    if rtdb is None:
        return {n: campo_publicado(mk, n) for n in
                ('assessorias', 'mentorias', 'mentorias_qtd', 'fixos', 'fixos_qtd',
                 'extra_receita', 'extra_despesa')}
    qtd = rtdb['ment_qtd'].get(mk, 0)
    return {
        'assessorias':   round(rtdb['assess'].get(mk, 0.0), 2),
        'mentorias':     round(qtd * rtdb['preco'], 2),
        'mentorias_qtd': qtd,
        'fixos':         rtdb['fixos'],
        'fixos_qtd':     rtdb['fixos_qtd'],
        'extra_receita': round(rtdb['extra_rec'].get(mk, 0.0), 2),
        'extra_despesa': round(rtdb['extra_desp'].get(mk, 0.0), 2),
    }

def saas_do_mes(mk):
    """Valor do mês: o recém-lido ou, se a leitura falhou, o já publicado."""
    if saas_mes is not None:
        return round(saas_mes.get(mk, 0.0), 2)
    return saas_publicado(mk)

print('🎨 Buscando criativos (mês vigente)...')
criativos = meta_ads(meta_token, m_start.strftime('%Y-%m-%d'), until_str)

MESES = {1:'Jan',2:'Fev',3:'Mar',4:'Abr',5:'Mai',6:'Jun',7:'Jul',8:'Ago',9:'Set',10:'Out',11:'Nov',12:'Dez'}

def fmt_mes(mk):
    yr, mo = int(mk[:4]), int(mk[5:7])
    return f'{MESES[mo]}/{yr}'

# Todos os meses com atividade (Hotmart ou Meta ou receita externa)
all_months = sorted(set(list(hm_mes.keys()) + list(meta_mes.keys())
                        + list(RECEITA_EXTERNA.keys())
                        + list(saas_mes.keys() if saas_mes else [])
                        + (list(rtdb['assess'].keys()) + list(rtdb['ment_qtd'].keys())
                           + list(rtdb['extra_rec'].keys()) + list(rtdb['extra_desp'].keys())
                           if rtdb else [])))
prev_months = [m for m in all_months if m < curr_key]

# Semanas de um conjunto de dias
def semanas(days, hm, meta):
    result, chunks, chunk = [], [], []
    for d in days:
        chunk.append(d)
        if len(chunk) == 7:
            chunks.append(chunk); chunk = []
    if chunk: chunks.append(chunk)
    for i, ch in enumerate(chunks):
        sv = sum(hm.get(d, {}).get('v', 0)     for d in ch)
        sb = sum(hm.get(d, {}).get('bruto', 0) for d in ch)
        sl = sum(hm.get(d, {}).get('liq', 0)   for d in ch)
        ss = sum(meta.get(d, {}).get('gasto', 0) for d in ch)
        result.append({
            'semana': f'Semana {i+1}',
            'periodo': f'{datetime.strptime(ch[0],"%Y-%m-%d").strftime("%d/%m")} – {datetime.strptime(ch[-1],"%Y-%m-%d").strftime("%d/%m")}',
            'vendas': sv, 'bruto': round(sb, 2), 'liq': round(sl, 2),
            'gasto_meta': round(ss, 2), 'lucro': round(sl - ss, 2),
            'roas': round(sl / ss, 2) if ss > 0 else 0,
            'atual': i == len(chunks) - 1
        })
    return result

# Histórico mensal (meses fechados, mais recente primeiro)
historico = []
for mk in reversed(prev_months):
    hm_m  = hm_mes.get(mk, {})
    mt_m  = meta_mes.get(mk, {})
    ext   = RECEITA_EXTERNA.get(mk, {})

    tb_m  = hm_m.get('bruto', 0)
    tl_m  = hm_m.get('liq', 0) + ext.get('liq', 0)   # soma receita externa
    ts_m  = mt_m.get('gasto', 0)

    entry = {
        'mes': fmt_mes(mk), 'mes_key': mk,
        'vendas': hm_m.get('v', 0), 'bruto': round(tb_m, 2),
        'liq': round(tl_m, 2), 'gasto_meta': round(ts_m, 2),
        'lucro': round(tl_m - ts_m, 2),
        'roas': round(tl_m / ts_m, 2) if ts_m > 0 else 0
    }
    if ext:
        entry['receita_externa'] = round(ext['liq'], 2)
        entry['fonte_externa']   = ext['fonte']
    saas_m = saas_do_mes(mk)
    if saas_m is not None:
        entry['saas'] = saas_m
    for nome, valor in extras_do_mes(mk).items():
        if valor is not None:
            entry[nome] = valor
    historico.append(entry)

# Monta o JSON de um mês (kpis + dias + semanas; criativos só no vigente)
def build_month(mk):
    days = sorted(set(
        [d for d in hm_dia if d.startswith(mk)] +
        [d for d in meta_dia if d.startswith(mk)]
    ))
    ext = RECEITA_EXTERNA.get(mk, {})

    tv = sum(hm_dia[d]['v']     for d in days)
    tb = sum(hm_dia[d]['bruto'] for d in days)
    tl = sum(hm_dia[d]['liq']   for d in days) + ext.get('liq', 0)
    ts = sum(meta_dia.get(d, {}).get('gasto', 0) for d in days)
    tlr = tl - ts

    dias_out = []
    for d in days:
        h = hm_dia.get(d, {}); m = meta_dia.get(d, {})
        liq = h.get('liq', 0); gasto = m.get('gasto', 0)
        dias_out.append({
            'dia': datetime.strptime(d, '%Y-%m-%d').strftime('%d/%m'),
            'vendas': h.get('v', 0), 'bruto': round(h.get('bruto', 0), 2),
            'liq': round(liq, 2), 'gasto_meta': round(gasto, 2),
            'gasto_por_conta': m.get('por_conta', {}),
            'lucro': round(liq - gasto, 2),
            'roas': round(liq / gasto, 2) if gasto > 0 else 0
        })

    is_curr = mk == curr_key
    yr, mo = int(mk[:4]), int(mk[5:7])
    if is_curr:
        periodo = f'{m_start.strftime("%d/%m")} – {today.strftime("%d/%m/%Y")}'
    else:
        periodo = f'01/{mo:02d} – {calendar.monthrange(yr, mo)[1]:02d}/{mo:02d}/{yr}'

    data = {
        'gerado_em': now.strftime('%d/%m/%Y às %H:%M (BRT)'),
        'periodo': periodo,
        'mes_key': mk,
        'kpis': {
            'vendas': tv, 'bruto': round(tb, 2), 'liq': round(tl, 2),
            'gasto_meta': round(ts, 2), 'lucro': round(tlr, 2),
            'roas': round(tl / ts, 2) if ts > 0 else 0,
            'ticket': round(tb / tv, 2) if tv > 0 else 0
        },
        'dias': dias_out,
        'semanas': semanas(days, hm_dia, meta_dia),
        'criativos': criativos if is_curr else [],
        'historico': historico
    }
    if ext:
        data['kpis']['receita_externa'] = round(ext['liq'], 2)
        data['kpis']['fonte_externa']   = ext['fonte']
    # SaaS entra como campo próprio, FORA de 'liq' e de 'lucro': a aba Financeiro
    # do Hub soma o SaaS à parte, e embutir aqui contaria a receita duas vezes.
    saas_m = saas_do_mes(mk)
    if saas_m is not None:
        data['kpis']['saas'] = saas_m
    # Agregados do Firebase: só totais, nunca nome de loja ou descrição.
    for nome, valor in extras_do_mes(mk).items():
        if valor is not None:
            data['kpis'][nome] = valor
    return data

# Grava um JSON por mês + latest
os.makedirs('data', exist_ok=True)
for mk in prev_months + [curr_key]:
    with open(f'data/{mk}.json', 'w', encoding='utf-8') as f:
        json.dump(build_month(mk), f, ensure_ascii=False, indent=2)

data_curr = build_month(curr_key)
with open('data/latest.json', 'w', encoding='utf-8') as f:
    json.dump(data_curr, f, ensure_ascii=False, indent=2)

k = data_curr['kpis']
print(f'✅ Dados salvos: data/latest.json + {len(prev_months)+1} arquivos mensais')
print(f"   {k['vendas']} vendas · R${k['liq']:.0f} líq · R${k['gasto_meta']:.0f} Meta · Lucro R${k['lucro']:.0f} · ROAS {k['roas']:.2f}x")
if 'saas' in k:
    print(f"   SaaS do mês: R${k['saas']:.2f} (líquido, já sem a taxa do Mercado Pago)")
