"""contact.py out.png img1 img2 ... — glue preview renders into one strip for quick review"""
import sys
from PIL import Image
ims=[Image.open(p).convert('RGB') for p in sys.argv[2:]]
h=max(i.height for i in ims); W=sum(i.width for i in ims)
s=Image.new('RGB',(W,h),'white'); x=0
for i in ims: s.paste(i,(x,0)); x+=i.width
s.save(sys.argv[1])
