import re,sys,io,json,urllib.request,time
from concurrent.futures import ProcessPoolExecutor
import pyarrow.parquet as pq, pyarrow.compute as pc
B='https://overturemaps-us-west-2.s3.amazonaws.com/'
class H(io.RawIOBase):
    def __init__(s,u,n): s.u=u;s.n=n;s.p=0
    def readable(s):return True
    def seekable(s):return True
    def seek(s,o,w=0): s.p=o if w==0 else s.p+o if w==1 else s.n+o; return s.p
    def tell(s):return s.p
    def read(s,n=-1):
        if n is None or n<0:n=s.n-s.p
        if n==0:return b''
        for t in range(6):
            try:
                r=urllib.request.urlopen(urllib.request.Request(s.u,headers={'Range':f'bytes={s.p}-{s.p+n-1}'}),timeout=60).read()
                if len(r)==n: break
            except Exception as e:
                if t==5: raise
                time.sleep(2**t)
        s.p+=len(r); return r
def one(a):
    k,n=a; f=pq.ParquetFile(H(B+k,n),pre_buffer=True); out=[]
    names=[f.metadata.row_group(0).column(i).path_in_schema for i in range(f.metadata.num_columns)]
    ic=names.index('class')
    good=[]
    for g in range(f.metadata.num_row_groups):
        s=f.metadata.row_group(g).column(ic).statistics
        if s is None or not s.has_min_max or (s.min<='volcano' and s.max>='peak'): good.append(g)
    for b in f.iter_batches(row_groups=good,columns=['names.primary','names.common','class','source_tags','wikidata','elevation','bbox']):
        b=b.filter(pc.is_in(b['class'],pc.pa.array(['peak','volcano'])) if hasattr(pc,'pa') else pc.or_(pc.equal(b['class'],'peak'),pc.equal(b['class'],'volcano')))
        for r in b.to_pylist():
            nm=r['names'] or {}
            if not nm.get('primary'): continue
            t=dict(r['source_tags'] or []); bb=r['bbox']
            c=dict(nm.get('common') or [])
            out.append([nm['primary'],c.get('en'),len(c),r['class'],r['wikidata'],r['elevation'],round((bb['xmin']+bb['xmax'])/2,5),round((bb['ymin']+bb['ymax'])/2,5),t])
    return out
if __name__=='__main__':
    x=open(sys.argv[1]).read()
    k=[(a,int(b)) for a,b in re.findall(r'<Key>(.*?)</Key>.*?<Size>(\d+)</Size>',x,re.S)]
    n=0
    with ProcessPoolExecutor(12) as ex, open(sys.argv[2],'w') as o:
        for i,r in enumerate(ex.map(one,k)):
            n+=len(r); print(i,len(r),n,flush=True)
            for q in r: o.write(json.dumps(q,ensure_ascii=False)+'\n')
