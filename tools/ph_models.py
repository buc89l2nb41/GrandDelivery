import json, os, sys, urllib.request
op = urllib.request.build_opener(); op.addheaders = [('User-Agent', 'hero-scene-asset-fetch/0.1')]; urllib.request.install_opener(op)
out = sys.argv[1]
ids = sys.argv[2:]
for i in ids:
    d = json.load(urllib.request.urlopen(f"https://api.polyhaven.com/files/{i}"))
    g = d['gltf']['1k']['gltf']
    dst = os.path.join(out, i); os.makedirs(dst, exist_ok=True)
    urllib.request.urlretrieve(g['url'], os.path.join(dst, os.path.basename(g['url'])))
    tot = g.get('size', 0)
    for rel, info in g.get('include', {}).items():
        p = os.path.join(dst, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
        urllib.request.urlretrieve(info['url'], p); tot += info.get('size', 0)
    print(i, round(tot/1e6, 1), 'MB')
