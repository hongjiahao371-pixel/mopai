"""生成一份测试 docx：标题/加粗/列表/引用/表格/图片全覆盖"""
from docx import Document
from docx.shared import RGBColor
from PIL import Image
import io, os

os.makedirs("testdoc", exist_ok=True)

# 生成一张测试图
img = Image.new("RGB", (200, 100), (7, 193, 96))
img.save("testdoc/test.png")

doc = Document()
doc.add_heading("618 NAS 选购指南", level=1)
doc.add_heading("入门机型推荐", level=2)
p = doc.add_paragraph("这一台是")
run = p.add_run("闭眼入")
run.bold = True
p.add_run("级别的存在，适合新手。")
doc.add_paragraph("群晖 DS925+", style="List Bullet")
doc.add_paragraph("绿联 DXP4800", style="List Bullet")
doc.add_paragraph("存储的尽头是回忆的容灾。", style="Quote")
doc.add_heading("参数对比", level=3)
table = doc.add_table(rows=2, cols=2)
table.style = "Table Grid"
table.rows[0].cells[0].text = "机型"
table.rows[0].cells[1].text = "价格"
table.rows[1].cells[0].text = "DS925+"
table.rows[1].cells[1].text = "4999"
doc.add_picture("testdoc/test.png")

doc.save("testdoc/test.docx")
print("docx created:", os.path.getsize("testdoc/test.docx"), "bytes")
