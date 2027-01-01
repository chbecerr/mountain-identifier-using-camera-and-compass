import json,collections,re,math,sys,os,unicodedata
P=[json.loads(l) for l in open(sys.argv[1])]; out=sys.argv[2]
def num(s):
    m=re.match(r'^\s*(\d+(?:[.,]\d+)?)\s*(m|ft|\')?\s*$',str(s or ''))
    if not m: return None
    v=float(m[1].replace(',','.')); return v*.3048 if m[2] in('ft',"'") else v
def latin(s): 
    L=[c for c in s if c.isalpha()]
    return bool(L) and sum('LATIN' in unicodedata.name(c,'') for c in L)/len(L)>.8
rows=[]
for n,en,langs,cls,wd,ele,lon,lat,t in P:
    q=int(wd[1:]) if wd and re.fullmatch(r'Q\d+',wd) else None
    wp=t.get('wikipedia'); prom=num(t.get('prominence')) or 0
    if ele is not None and prom>ele+1: prom=0
    if ele is not None and not -420<=ele<=8900: ele=None
    old=q is not None and q<20_000_000
    if not(wp or langs>=3 or prom>=300 or old): continue
    imp=t.get('importance')
    s=(6 if wp else 0)+min(langs,40)*.5+min(prom/150,14)+(2 if old else 0)+{'international':10,'national':5}.get(imp,0)+(1 if cls=='volcano' else 0)
    name=en or (n if latin(n) else t.get('int_name') or n)
    name=re.split(r'\s*[;]\s*',name)[0].strip()
    local=n if n!=name and len(n)<60 else 0
    wiki=wp if wp and re.match(r'^[a-z\-]{2,12}:',wp) else ('Q%d'%q if q else 0)
    if wp and not wp.startswith('en:') and en and q: wiki='e%d'%q  # English article exists; reach it through Wikidata
    rows.append([name,round(lat,5),round(lon,5),ele,round(s,1),wiki,local])
# merge duplicates (same name within ~600 m)
rows.sort(key=lambda r:-r[4]); seen=collections.defaultdict(list); keep=[]
for r in rows:
    k=r[0].lower()
    if any(math.hypot((r[1]-a)*111e3,(r[2]-b)*111e3*math.cos(math.radians(a)))<600 for a,b in seen[k]): continue
    seen[k].append((r[1],r[2])); keep.append(r)
cells=collections.defaultdict(list)
for r in keep: cells[(min(int((r[1]+90)//10),17),int((r[2]+180)//10)%36)].append(r)
for (a,b),v in cells.items():
    json.dump(v,open(f'{out}/{a}_{b}.json','w'),ensure_ascii=False,separators=(',',':'))
json.dump(sorted(f'{a}_{b}' for a,b in cells),open(f'{out}/index.json','w'),separators=(',',':'))
print(len(keep),'cells',len(cells),'noele',sum(r[3] is None for r in keep),'max',max(len(v) for v in cells.values()))
sc=sorted(r[4] for r in keep); print([sc[int(len(sc)*q)] for q in(.1,.25,.5,.75,.9,.97,.99)])
for r in keep[:25]: print(r)
for nm in ['Bishop Peak','Mount Diablo','Longs Peak','Mount Tamalpais','Black Hill','Little Tahoma Peak']: print([r for r in keep if r[0]==nm])
