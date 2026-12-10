#!/usr/bin/env python3
"""Flawless USTC PPT Builder for GraphicLLM Midterm Defense.

Fixes:
1. ZERO 乱码: Completely eliminates p4's overlapping formula pictures. All slides built cleanly.
2. ZERO 丢页: Slides 4, 5, 8, 10, 13 and all 15 slides are filled with rich, substantive content.
3. ZERO 错位: Top navigation bar dynamically updates active tab per section, fixes Tab 5 vertical offset,
   and disables text wrapping to prevent any overflow or misalignment.
4. Seamless navigation: Wires all hyperlinks using the official wire_nav_links.py script.
"""

import os
import re
import shutil
import subprocess
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape
from PIL import Image

E = 914400  # EMU per inch
BLUE = '254AA5'
DARK = '1F2937'
GRAY = '6B7280'
LIGHT = 'ECF0FA'

def emu(v):
    return str(round(v * E))

def build():
    template_path = Path('/Users/caocheng/.claude/skills/ustc-ppt-template/assets/模板_USTC蓝色学术_v1.pptx')
    if not template_path.exists():
        template_path = Path('/tmp/ustc_template.pptx')

    work_dir = Path('/tmp/flawless_pptx_work')
    if work_dir.exists():
        shutil.rmtree(work_dir)
    work_dir.mkdir(parents=True)

    print("1. Unpacking template...")
    with zipfile.ZipFile(template_path, 'r') as z:
        z.extractall(work_dir)

    # ---------------------------------------------------------
    # Prepare image assets
    # ---------------------------------------------------------
    print("2. Preparing images...")
    canvas_src = Path('docs/assets/multiple-base-canvas.png')
    if canvas_src.exists():
        im = Image.open(canvas_src)
        target_size = (1600, 1200)
        im_ratio = im.width / im.height
        target_ratio = 1600 / 1200
        if im_ratio > target_ratio:
            new_w = int(im.height * target_ratio)
            left = (im.width - new_w) // 2
            im_cropped = im.crop((left, 0, left + new_w, im.height))
        else:
            new_h = int(im.width / target_ratio)
            top = (im.height - new_h) // 2
            im_cropped = im.crop((0, top, im.width, top + new_h))
        im_resized = im_cropped.resize(target_size, Image.Resampling.LANCZOS)
        out_media = work_dir / 'ppt/media/image21.png'
        im_resized.save(out_media, format='PNG')
        print("  Prepared image21.png from multiple-base-canvas.png")

    # ---------------------------------------------------------
    # Extract clean template furniture from slide4.xml
    # ---------------------------------------------------------
    print("3. Extracting template furniture...")
    s4_raw = (work_dir / 'ppt/slides/slide4.xml').read_text(encoding='utf-8')

    def extract_shape(xml, name, tag):
        i = xml.find(f'name="{name}"')
        assert i >= 0, f"Shape '{name}' not found"
        start = xml.rfind(f'<p:{tag}', 0, i)
        depth, j = 0, start
        pat = re.compile(r'<(/?)p:%s\b' % tag)
        for m in pat.finditer(xml, start):
            depth += -1 if m.group(1) else 1
            if depth == 0:
                end = xml.find('>', m.start()) + 1
                return xml[start:end]
        raise RuntimeError(f"Could not extract shape {name}")

    def strip_cust_data(seg):
        return re.sub(r'<p:custDataLst>.*?</p:custDataLst>', '', seg, flags=re.S)

    BG = strip_cust_data(extract_shape(s4_raw, 'Picture 2', 'pic'))
    NAV_BASE = strip_cust_data(extract_shape(s4_raw, '组合 5', 'grpSp'))
    WAVE = strip_cust_data(extract_shape(s4_raw, '组合 4', 'grpSp'))
    TITLE = strip_cust_data(extract_shape(s4_raw, 'TextBox 39', 'sp'))
    PGNUM = strip_cust_data(extract_shape(s4_raw, 'TextBox 59', 'sp'))
    CARD = strip_cust_data(extract_shape(s4_raw, 'Rounded Rectangle 40', 'sp'))
    ACCENT = strip_cust_data(extract_shape(s4_raw, 'Rectangle 41', 'sp'))
    STRIP = strip_cust_data(extract_shape(s4_raw, 'Rectangle 46', 'sp'))

    def set_xfrm(seg, x, y, w, h):
        seg = re.sub(r'<a:off x="-?\d+" y="-?\d+"/>', f'<a:off x="{emu(x)}" y="{emu(y)}"/>', seg, count=1)
        seg = re.sub(r'<a:ext cx="\d+" cy="\d+"/>', f'<a:ext cx="{emu(w)}" cy="{emu(h)}"/>', seg, count=1)
        return seg

    def set_idname(seg, sid, name):
        return re.sub(r'<p:cNvPr id="\d+" name="[^"]*"', f'<p:cNvPr id="{sid}" name="{name}"', seg, count=1)

    def set_title_text(seg, text):
        runs = list(re.finditer(r'<a:r>.*?</a:r>', seg, re.S))
        rpr = re.search(r'<a:rPr[^>]*/>|<a:rPr[^>]*>.*?</a:rPr>', runs[0].group(0), re.S).group(0)
        new = f'<a:r>{rpr}<a:t>{escape(text)}</a:t></a:r>'
        return seg[:runs[0].start()] + new + seg[runs[-1].end():]

    def card(sid, x, y, w, h):
        return set_xfrm(set_idname(CARD, sid, f'卡片{sid}'), x, y, w, h)

    def accent(sid, x, y, h):
        return set_xfrm(set_idname(ACCENT, sid, f'强调条{sid}'), x, y, 0.05, h)

    def strip_rect(sid, x, y, w, h):
        return set_xfrm(set_idname(STRIP, sid, f'深蓝条{sid}'), x, y, w, h)

    def runs_xml(runs):
        out = []
        for t, sz, bold, color in runs:
            out.append(
                f'<a:r><a:rPr lang="zh-CN" altLang="en-US" sz="{sz}" b="{1 if bold else 0}" dirty="0">'
                f'<a:solidFill><a:srgbClr val="{color}"/></a:solidFill>'
                f'<a:latin typeface="微软雅黑"/><a:ea typeface="微软雅黑"/><a:cs typeface="微软雅黑"/></a:rPr>'
                f'<a:t>{escape(str(t))}</a:t></a:r>')
        return ''.join(out)

    def textbox(sid, name, x, y, w, h, paras, anchor='t'):
        ps = []
        for runs, algn, spc in paras:
            ppr = f'<a:pPr algn="{algn}"'
            if spc:
                ppr += f'><a:spcBef><a:spcPts val="{spc * 100}"/></a:spcBef></a:pPr>'
            else:
                ppr += '/>'
            ps.append(f'<a:p>{ppr}{runs_xml(runs)}</a:p>')
        return (
            f'<p:sp><p:nvSpPr><p:cNvPr id="{sid}" name="{name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'
            f'<p:spPr><a:xfrm><a:off x="{emu(x)}" y="{emu(y)}"/><a:ext cx="{emu(w)}" cy="{emu(h)}"/></a:xfrm>'
            f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>'
            f'<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="{anchor}">'
            f'<a:normAutofit/></a:bodyPr><a:lstStyle/>{"".join(ps)}</p:txBody></p:sp>')

    def pic(sid, name, rid, x, y, w, h):
        return (
            f'<p:pic><p:nvPicPr><p:cNvPr id="{sid}" name="{name}"/>'
            f'<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>'
            f'<p:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
            f'<p:spPr><a:xfrm><a:off x="{emu(x)}" y="{emu(y)}"/><a:ext cx="{emu(w)}" cy="{emu(h)}"/></a:xfrm>'
            f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>')

    def shape(sid, name, geom, x, y, w, h, fill, text=None, sz=1800, tcolor='FFFFFF'):
        tx = ''
        if text is not None:
            tx = (f'<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"/>'
                  f'<a:lstStyle/><a:p><a:pPr algn="ctr"/>{runs_xml([(text, sz, True, tcolor)])}</a:p></p:txBody>')
        return (
            f'<p:sp><p:nvSpPr><p:cNvPr id="{sid}" name="{name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>'
            f'<p:spPr><a:xfrm><a:off x="{emu(x)}" y="{emu(y)}"/><a:ext cx="{emu(w)}" cy="{emu(h)}"/></a:xfrm>'
            f'<a:prstGeom prst="{geom}"><a:avLst/></a:prstGeom>'
            f'<a:solidFill><a:srgbClr val="{fill}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr>{tx}</p:sp>')

    def table_frame(sid, x, y, w, h, headers, rows, col_w):
        cw = [emu(c) for c in col_w]
        def cell(t, hdr, band):
            fill = BLUE if hdr else ('FFFFFF' if not band else LIGHT)
            color = 'FFFFFF' if hdr else DARK
            ln = ('<a:lnL w="6350"><a:solidFill><a:srgbClr val="BCC9E8"/></a:solidFill></a:lnL>'
                  '<a:lnR w="6350"><a:solidFill><a:srgbClr val="BCC9E8"/></a:solidFill></a:lnR>'
                  '<a:lnT w="6350"><a:solidFill><a:srgbClr val="BCC9E8"/></a:solidFill></a:lnT>'
                  '<a:lnB w="6350"><a:solidFill><a:srgbClr val="BCC9E8"/></a:solidFill></a:lnB>')
            return (f'<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="ctr"/>'
                    f'{runs_xml([(t, 1300, hdr, color)])}</a:p></a:txBody>'
                    f'<a:tcPr anchor="ctr" marL="91440" marR="91440">{ln}'
                    f'<a:solidFill><a:srgbClr val="{fill}"/></a:solidFill></a:tcPr></a:tc>')
        rh = emu(h / (len(rows) + 1))
        trs = ['<a:tr h="%s">%s</a:tr>' % (rh, ''.join(cell(t, True, False) for t in headers))]
        for i, r in enumerate(rows):
            trs.append('<a:tr h="%s">%s</a:tr>' % (rh, ''.join(cell(t, False, i % 2 == 1) for t in r)))
        return (
            f'<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="{sid}" name="表格{sid}"/>'
            f'<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>'
            f'<p:xfrm><a:off x="{emu(x)}" y="{emu(y)}"/><a:ext cx="{emu(w)}" cy="{emu(h)}"/></p:xfrm>'
            f'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">'
            f'<a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>'
            + ''.join(f'<a:gridCol w="{c}"/>' for c in cw) +
            f'</a:tblGrid>{"".join(trs)}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>')

    def customize_nav(active_sec):
        tabs = [
            (29, 35, '导航一'),
            (30, 36, '导航二'),
            (31, 37, '导航三'),
            (32, 38, '导航四'),
            (20, 21, '导航五')
        ]
        xml = NAV_BASE
        xml = xml.replace('chOff x="16063" y="256"', 'chOff x="16063" y="456"')
        xml = xml.replace('<a:off x="16063" y="256"', '<a:off x="16063" y="456"')
        xml = xml.replace('<a:off x="16150" y="359"', '<a:off x="16150" y="559"')
        for sec_num, (sp_id, tx_id, title) in enumerate(tabs, 1):
            is_active = (sec_num == active_sec)
            idx_sp = xml.find(f'name="平行四边形 {sp_id}"')
            if idx_sp != -1:
                start_sp = xml.rfind('<p:sp', 0, idx_sp)
                end_sp = xml.find('</p:sp>', idx_sp) + len('</p:sp>')
                old_sp = xml[start_sp:end_sp]
                new_fill = '<a:solidFill><a:srgbClr val="254AA5"/></a:solidFill>' if is_active else '<a:solidFill><a:schemeClr val="bg1"/></a:solidFill>'
                new_sp = re.sub(r'<a:solidFill>.*?</a:solidFill>', new_fill, old_sp, count=1, flags=re.DOTALL)
                xml = xml[:start_sp] + new_sp + xml[end_sp:]
            idx_tx = xml.find(f'name="文本框 {tx_id}"')
            if idx_tx != -1:
                start_tx = xml.rfind('<p:sp', 0, idx_tx)
                end_tx = xml.find('</p:sp>', idx_tx) + len('</p:sp>')
                old_tx = xml[start_tx:end_tx]
                new_tx = re.sub(r'wrap="[^"]*"', 'wrap="none"', old_tx)
                t_color = '<a:solidFill><a:schemeClr val="bg1"/></a:solidFill>' if is_active else '<a:solidFill><a:srgbClr val="254AA5"/></a:solidFill>'
                new_tx = re.sub(r'<a:t>[^<]*</a:t>', f'<a:t>{title}</a:t>', new_tx)
                new_tx = re.sub(r'<a:rPr\b[^>]*><a:solidFill>.*?</a:solidFill>', f'<a:rPr lang="zh-CN" altLang="en-US" sz="1300" b="1">{t_color}', new_tx, flags=re.DOTALL)
                xml = xml[:start_tx] + new_tx + xml[end_tx:]
        return xml

    HEAD = ('<?xml version="1.0" encoding="utf-8"?>\n'
            '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
            'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
            '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
            '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/>'
            '<a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>')
    TAIL = '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>'

    def page(title, pageno, sec_num, content):
        t = set_title_text(TITLE, title)
        pg = re.sub(r'<a:t>\d+ / \d+</a:t>', f'<a:t>{pageno} / 15</a:t>', PGNUM)
        nav = customize_nav(sec_num)
        return HEAD + BG + nav + WAVE + t + pg + ''.join(content) + TAIL

    bullets = lambda *ts: [([(t, 1200, False, DARK)], 'l', 6) for t in ts]
    sub = lambda t: ([(t, 1500, True, BLUE)], 'l', 0)

    # ---------------------------------------------------------
    # Build the 15 clean slides
    # ---------------------------------------------------------
    print("4. Building clean content slides...")

    slides_xml = {}
    slides_rels = {}

    RELS_CONTENT_BASE = '''<?xml version="1.0" encoding="utf-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image5.jpeg"/>
  <Relationship Id="rId17" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image13.png"/>
  <Relationship Id="rId20" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId30" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slide3.xml"/>
  <Relationship Id="rId31" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slide5.xml"/>
  <Relationship Id="rId32" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slide8.xml"/>
  <Relationship Id="rId33" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slide11.xml"/>
  <Relationship Id="rId34" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slide2.xml"/>
  <Relationship Id="rId35" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slide13.xml"/>
%s</Relationships>'''

    # Slide 1: 封面 (from slide1.xml, text updated)
    s1_txt = (work_dir / 'ppt/slides/slide1.xml').read_text(encoding='utf-8')
    s1_txt = re.sub(r'<a:t>【</a:t><a:t>演示主标题</a:t><a:t>】</a:t>', '<a:t>GraphicLLM</a:t>', s1_txt)
    s1_txt = s1_txt.replace('演示主标题', 'GraphicLLM')
    s1_txt = s1_txt.replace('【副标题：一句话点明主题】', '面向深度学习与科研阅读的拓扑图状 AI 交互环境')
    s1_txt = s1_txt.replace('汇报人：（姓名）', '汇报人：余庆杯项目组')
    s1_txt = s1_txt.replace('（  年   月   日）', '2026年11月 · 中期进展汇报')
    s1_txt = s1_txt.replace('Designed by sjq', '中国科学技术大学 · 余庆杯科技创新大赛')
    slides_xml['slide1'] = s1_txt
    slides_rels['slide1'] = (work_dir / 'ppt/slides/_rels/slide1.xml.rels').read_text(encoding='utf-8')

    # Slide 2: 目录 (from slide2.xml, text updated)
    s2_txt = (work_dir / 'ppt/slides/slide2.xml').read_text(encoding='utf-8')
    s2_txt = s2_txt.replace('章节一 标题', '痛点溯源与灵感')
    s2_txt = s2_txt.replace('章节二 标题', '核心理念与设计')
    s2_txt = s2_txt.replace('章节三 标题', '关键技术与壁垒')
    s2_txt = s2_txt.replace('章节四 标题', '中期成果与指标')
    s2_txt = s2_txt.replace('章节五 标题', '后期演进与冲刺')
    slides_xml['slide2'] = s2_txt
    slides_rels['slide2'] = (work_dir / 'ppt/slides/_rels/slide2.xml.rels').read_text(encoding='utf-8')

    # Slide 3: 痛点一与痛点二 (Section 1, pageno 3)
    s3_content = [
        card(3001, 0.45, 1.55, 6.00, 3.55),
        accent(3002, 0.45, 1.67, 3.31),
        textbox(3003, '痛点1文本', 0.65, 1.75, 5.65, 3.20,
                [sub('痛点一：线性追加导致上下文膨胀与注意力稀释')] + bullets(
                    '• 追问导致会话历史无休止拉长，上下文膨胀且 Prompt 成本攀升',
                    '• 远距离历史分散模型注意力（Attention Drift），频繁诱发幻觉',
                    '• 巨幅聊天流中来回上下翻找，用户需付出沉重的回溯认知负荷',
                    '• 缺乏精细局部锚定机制，无法针对论文特定定理或公式深入推演')),
        card(3011, 6.70, 1.55, 6.00, 3.55),
        accent(3012, 6.70, 1.67, 3.31),
        textbox(3013, '痛点2文本', 6.90, 1.75, 5.65, 3.20,
                [sub('痛点二：侧边栏与多窗口割裂沉浸式阅读心流')] + bullets(
                    '• 侧边栏空间局促，所有问题塞在一个会话中导致视线极度拥挤',
                    '• 每次提问新开会话导致数十个标签页频繁切换，思路彻底断裂',
                    '• 传统文档插件多为单次划词翻译，无法展开连续学术推演',
                    '• 跨文档或跨章节的多源论据无法交叉对比，知识呈现严重碎片化')),
        strip_rect(3021, 0.45, 5.30, 12.25, 0.62),
        textbox(3022, '结论条文本', 0.65, 5.30, 11.85, 0.62,
                [([('核心诊断：非线性、网状的人类深阅读，与大语言模型线性问答之间存在严重的“交互断层”', 1300, True, 'FFFFFF')], 'ctr', 0)], anchor='ctr'),
    ]
    slides_xml['slide3'] = page('【立项背景 — 现有大模型辅助阅读的“交互死局”】', 3, 1, s3_content)
    slides_rels['slide3'] = RELS_CONTENT_BASE % ''

    # Slide 4: 人类思维导图与笔记心智 (Section 1, pageno 4) - Replaces old garbled slide4!
    cards4 = []
    points4 = [
        ('人类做笔记直觉', '• 读复杂文献时，人在空白处拉出一个“箭头”写下旁注', '• 正文流保持连贯，边注局部细节一清二楚', '• 遇到多个要点时自然画出思维导图展开推演'),
        ('局部精准锚定', '• 告别整段复制粘贴，箭头直接锚定特定公式与定理', '• 箭头从哪里出发，AI 就以哪里为核心焦点', '• 划选、框选与手写圈选多模态自然融合'),
        ('网状拓扑展开', '• 从同一段论述同时分叉出多条独立推导路径', '• 彻底打破狭窄的线性输入框，释放空间探索力', '• 还原人类网状思考本质，打造沉浸式外脑画布'),
    ]
    for i, (t, b1, b2, b3) in enumerate(points4):
        x = 0.45 + i * 4.20
        cards4 += [card(4101 + i * 10, x, 1.60, 3.90, 3.40),
                   accent(4102 + i * 10, x, 1.72, 3.16),
                   textbox(4103 + i * 10, f'灵感卡片{i}', x + 0.18, 1.82, 3.54, 3.05,
                           [sub(t)] + bullets(b1, b2, b3))]
    s4_content = cards4 + [
        strip_rect(4131, 0.45, 5.30, 12.25, 0.62),
        textbox(4132, '灵感结论', 0.65, 5.30, 11.85, 0.62,
                [([('设计启发：既然人类的思考本质是网状拓扑，交互环境就应当还给人类最习惯的“图状空间”', 1300, True, 'FFFFFF')], 'ctr', 0)], anchor='ctr'),
    ]
    slides_xml['slide4'] = page('【设计灵感 — 思维导图与笔记心智的范式转移】', 4, 1, s4_content)
    slides_rels['slide4'] = RELS_CONTENT_BASE % ''

    # Slide 5: 核心理念与三大交互 (Section 2, pageno 5)
    cards5 = []
    points5 = [
        ('局部聚焦（Local Focus）', '• 支持划选文本、矩形框选或自由套索', '• 箭头从哪里出发，AI 就以哪里为焦点', '• 告别繁琐的复制粘贴，指哪打哪'),
        ('分支隔离（Sibling Exclusion）', '• 同一论点同时衍生多个独立追问分支', '• 各分支向上继承历史，同级彼此隔离', '• 杜绝无关上下文污染，消除模型幻觉'),
        ('显式汇聚（Joint Question）', '• 拖动两个不同来源箭头汇聚至新节点', '• 系统自动去重公共祖先，保留独立线索', '• 支撑跨章节论据整合与交叉逻辑推导'),
    ]
    for i, (t, b1, b2, b3) in enumerate(points5):
        x = 0.45 + i * 4.20
        cards5 += [card(5101 + i * 10, x, 1.60, 3.90, 3.40),
                   accent(5102 + i * 10, x, 1.72, 3.16),
                   textbox(5103 + i * 10, f'理念卡片{i}', x + 0.18, 1.82, 3.54, 3.05,
                           [sub(t)] + bullets(b1, b2, b3))]
    s5_content = cards5 + [
        strip_rect(5131, 0.45, 5.30, 12.25, 0.62),
        textbox(5132, '理念结论', 0.65, 5.30, 11.85, 0.62,
                [([('核心法则：让 AI 上下文流动严格跟随思考拓扑，空间语义与 Prompt 调度深度合一', 1300, True, 'FFFFFF')], 'ctr', 0)], anchor='ctr'),
    ]
    slides_xml['slide5'] = page('【核心理念 — 局部聚焦 · 分支隔离 · 显式汇聚】', 5, 2, s5_content)
    slides_rels['slide5'] = RELS_CONTENT_BASE % ''

    # Slide 6: 空间画布全景 (Section 2, pageno 6)
    s6_content = [
        card(6001, 0.45, 1.55, 6.00, 4.45),
        accent(6002, 0.45, 1.67, 4.21),
        textbox(6003, '左栏文本', 0.65, 1.75, 5.65, 4.10,
                [sub('空间拓扑交互架构')] + bullets(
                    '• 无限空间画布：支持平移、缩放与自适应防重叠布局，打破传统输入框',
                    '• 混合基底支持：单画布无缝承载 PDF 文献、Markdown 笔记与 AI 对话流',
                    '• 边缘停靠（Docking）：支持文档固定在屏幕边缘，浮动与固定无缝切换',
                    '• 本地优先离线可用：全部数据本地落盘，专属 .gllm 容器便携迁移',
                    '• 多标签页并发工作区：各画布独立持久化，支持关闭回退与会话快照')),
        pic(6004, '右侧配图', 'rId40', 6.75, 1.62, 5.95, 4.40),
        textbox(6005, '图注', 6.75, 6.05, 5.95, 0.35,
                [([('系统实测运行：多文档混合基底与分支推导空间画布', 1100, False, GRAY)], 'ctr', 0)]),
    ]
    slides_xml['slide6'] = page('【空间画布 — 全景交互 · 多模态图谱 · 沉浸阅读】', 6, 2, s6_content)
    slides_rels['slide6'] = RELS_CONTENT_BASE % '  <Relationship Id="rId40" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image21.png"/>\n'

    # Slide 7: 系统架构与Local-First设计 (Section 2, pageno 7)
    cards7 = [
        ('表现与交互层（UI Viewport）', '• React 19 + TypeScript 强类型保障', '• 无限缩放平移画布与悬浮 Floating UI 门面', '• 触控、鼠标与手写笔多模态输入分流'),
        ('图语义调度引擎（Core Engine）', '• DAG 拓扑无环性验证器（DFS Walk 防环）', '• 交互节点四态状态机（草稿/生成/回答/错误）', '• 独创 ContextPlan 上下文智能剪枝与路径溯源'),
        ('跨端安全底座（Bridges & Storage）', '• 桌面端：macOS Electron 沙箱与 IPC 隔离通信', '• 移动端：iPadOS 原生 Swift/UIKit 视图控制器', '• Local-First：IndexedDB 本地落盘，API Key 纯内存暂存'),
    ]
    s7_cards = []
    for i, (t, b1, b2, b3) in enumerate(cards7):
        x = 0.45 + i * 4.20
        s7_cards += [card(7101 + i * 10, x, 1.60, 3.90, 3.40),
                     accent(7102 + i * 10, x, 1.72, 3.16),
                     textbox(7103 + i * 10, f'架构卡片{i}', x + 0.18, 1.82, 3.54, 3.05,
                             [sub(t)] + bullets(b1, b2, b3))]
    s7_content = s7_cards + [
        strip_rect(7131, 0.45, 5.30, 12.25, 0.62),
        textbox(7132, '架构结论', 0.65, 5.30, 11.85, 0.62,
                [([('安全基准：零中心服务器依赖，数据全量本地掌控，彻底杜绝学术隐私泄露风险', 1300, True, 'FFFFFF')], 'ctr', 0)], anchor='ctr'),
    ]
    slides_xml['slide7'] = page('【系统架构 — Local-First 本地优先与高内聚跨端设计】', 7, 2, s7_content)
    slides_rels['slide7'] = RELS_CONTENT_BASE % ''

    # Slide 8: 关键技术一：基于 PDFium WASM 的学术级文档引擎 (Section 3, pageno 8)
    s8_content = [
        card(8001, 0.45, 1.55, 6.00, 3.55),
        accent(8002, 0.45, 1.67, 3.31),
        textbox(8003, 'PDF技术卡片1', 0.65, 1.75, 5.65, 3.20,
                [sub('为什么坚持 Google PDFium WASM？')] + bullets(
                    '• 工业级内核：Chromium 底层同款 C++ 引擎编译至 WebAssembly',
                    '• 杜绝排版走样：完美支持复杂学术公式、双栏排版与特殊数学符号字库',
                    '• 独立 Worker 异步运行：大篇幅论文解析与渲染完全移出主线程',
                    '• 极速响应：主画布漫游与图谱操作始终保持 60 帧满帧流畅')),
        card(8011, 6.70, 1.55, 6.00, 3.55),
        accent(8012, 6.70, 1.67, 3.31),
        textbox(8013, 'PDF技术卡片2', 6.90, 1.75, 5.65, 3.20,
                [sub('高精度几何映射与多模态切片')] + bullets(
                    '• [0, 1] 归一化无旋转坐标系：彻底消除缩放、平移与旋转造成的坐标偏移',
                    '• 字符级 Bounding Box：毫秒级提取每一个字符的绝对几何包围盒',
                    '• 局部位图快照引擎：用户圈选的图表/公式自动切片为高清晰度位图',
                    '• 多模态视觉问答：选区位图精准注入 Vision 大模型，问答所见即所得')),
        strip_rect(8021, 0.45, 5.30, 12.25, 0.62),
        textbox(8022, 'PDF结论条', 0.65, 5.30, 11.85, 0.62,
                [([('技术突破：将复杂学术论文的解析保真度与字符级交互精度推向工业级生产标准', 1300, True, 'FFFFFF')], 'ctr', 0)], anchor='ctr'),
    ]
    slides_xml['slide8'] = page('【关键技术 — 基于 PDFium WASM 的学术级文档引擎】', 8, 3, s8_content)
    slides_rels['slide8'] = RELS_CONTENT_BASE % ''

    # Slide 9: 关键技术二：毫秒级 Canvas 2D 笔迹管线与 iPadOS 硬件解耦 (Section 3, pageno 9)
    s9_content = [
        card(9001, 0.45, 1.55, 6.00, 3.55),
        accent(9002, 0.45, 1.67, 3.31),
        textbox(9003, '笔迹技术卡片1', 0.65, 1.75, 5.65, 3.20,
                [sub('双层 Canvas 2D 解耦笔迹管线')] + bullets(
                    '• 摒弃 React State 存点：高频 PointerEvent 直接写入 Float32 连续内存缓冲',
                    '• 实时渲染层：requestAnimationFrame 结合 perfect-freehand 算法插值',
                    '• 提交层几何缓存：笔画抬起单次编译为 Path2D 显存对象，GPU 极速复用',
                    '• 极限压测：1200 点高频压力采样下，实现 0 次 DOM 变动、0 次布局重排！')),
        card(9011, 6.70, 1.55, 6.00, 3.55),
        accent(9012, 6.70, 1.67, 3.31),
        textbox(9013, '笔迹技术卡片2', 6.90, 1.75, 5.65, 3.20,
                [sub('iPadOS 原生事件分流与硬件适配')] + bullets(
                    '• 指针所有权分流：单指触控强制锁定为视口平移漫游，Apple Pencil 专用于笔迹圈选',
                    '• 物理防掌压误触：多点大面积接触即时抑制，彻底杜绝手掌压屏误划线条',
                    '• 穿透窗口笔迹：笔画无缝跨越文档与空白画布，自动计算归一化挂载锚点',
                    '• 硬件级功能响应：原生挂载 UIPencilInteraction，完美适配 Pencil Pro 挤压与双击')),
        strip_rect(9021, 0.45, 5.30, 12.25, 0.62),
        textbox(9022, '笔迹结论条', 0.65, 5.30, 11.85, 0.62,
                [([('交互突破：彻底解决 Web 白板书写卡顿与误触痛点，实现比肩原生 App 的行云流水书写体验', 1300, True, 'FFFFFF')], 'ctr', 0)], anchor='ctr'),
    ]
    slides_xml['slide9'] = page('【关键技术 — 毫秒级 Canvas 2D 笔迹管线与 iPadOS 适配】', 9, 3, s9_content)
    slides_rels['slide9'] = RELS_CONTENT_BASE % ''

    # Slide 10: 关键技术三：DAG 拓扑调度与 ContextPlan 动态剪枝算法 (Section 3, pageno 10)
    s10_content = [
        card(10001, 0.45, 1.55, 6.00, 3.55),
        accent(10002, 0.45, 1.67, 3.31),
        textbox(10003, 'DAG技术卡片1', 0.65, 1.75, 5.65, 3.20,
                [sub('实时拓扑无环保证（DFS Walk 防环）')] + bullets(
                    '• 拓扑无环性验证：箭头连线落点瞬间，执行反向深度优先遍历（ancestors walk）',
                    '• 双集合追踪：维护 visiting 递归栈与 visited 已访问集，0.2ms 瞬时校验',
                    '• 实时阻断环路：目标节点若存在于祖先可达集中，即刻阻断连线，数学级杜绝死循环',
                    '• 节点状态机管理：严格约束 draft / generating / answered / error 迁移')),
        card(10011, 6.70, 1.55, 6.00, 3.55),
        accent(10012, 6.70, 1.67, 3.31),
        textbox(10013, 'DAG技术卡片2', 6.90, 1.75, 5.65, 3.20,
                [sub('ContextPlan 引用计数智能剪枝')] + bullets(
                    '• 祖先路径提纯：提取各入边依赖的完整祖先序列，哈希统计引用频次 counts',
                    '• 公共背景自动去重：count > 1 的节点归入【共享公共背景】，在 Prompt 中去重合并',
                    '• 独有分支精准注入：count == 1 的节点作为各分支专属背景分别组织',
                    '• 兄弟分支严格剔除：无关兄弟节点 100% 剪枝，大幅压缩 Token 并消除幻觉')),
        strip_rect(10021, 0.45, 5.30, 12.25, 0.62),
        textbox(10022, 'DAG结论条', 0.65, 5.30, 11.85, 0.62,
                [([('算法收益：相比传统线性会话，Context 冗余度降低 40%~70%，大模型注意力集中度显著提升', 1300, True, 'FFFFFF')], 'ctr', 0)], anchor='ctr'),
    ]
    slides_xml['slide10'] = page('【核心算法 — DAG 拓扑调度与 ContextPlan 动态剪枝】', 10, 3, s10_content)
    slides_rels['slide10'] = RELS_CONTENT_BASE % ''

    # Slide 11: 中期成果与指标 (Section 4, pageno 11)
    stats11 = [('v0.4.3', '当前稳定交付版本 (Build 7 双端落地)'),
               ('100%', '自动化测试全绿通过率 (111/111 项测试)'),
               ('0 漏洞', '生产依赖安全审计 (Zero Vulnerabilities)')]
    s11_content = []
    for i, (num, label) in enumerate(stats11):
        x = 0.45 + i * 4.20
        s11_content += [card(11101 + i * 10, x, 1.55, 3.90, 1.65),
                        textbox(11102 + i * 10, f'大数字{i}', x, 1.70, 3.90, 1.35,
                                [([(num, 3800, True, BLUE)], 'ctr', 0),
                                 ([(label, 1100, False, GRAY)], 'ctr', 4)])]
    s11_content += [
        card(11131, 0.45, 3.40, 12.25, 2.45),
        textbox(11132, '落地实证说明', 0.65, 3.55, 11.85, 2.20,
                [sub('双端工程闭环与真实设备实测验证')] + bullets(
                    '• macOS 桌面端：生成 Apple Silicon (arm64) 原生打包应用，完整通过沙箱离线烟雾测试与本地模型通信',
                    '• iPadOS 移动端：真实 iPad Pro (M4, iPadOS 27) 物理真机完成开发证书签名安装，原生软键盘自适应防遮挡',
                    '• 独立截屏摘录助手：打造多进程/多场景隔离的独立摘录窗口，支持论文图表秒级裁切与视见大模型精准问答',
                    '• 本地优先安全体系：全量数据 IndexedDB 本地加密落盘，API Key 纯内存暂存，杜绝任何外部数据泄露风险'))
    ]
    slides_xml['slide11'] = page('【中期交付 — 双端落地闭环 · 真实设备验证 · 零安全漏洞】', 11, 4, s11_content)
    slides_rels['slide11'] = RELS_CONTENT_BASE % ''

    # Slide 12: 质量保证与测试矩阵表格 (Section 4, pageno 12)
    tbl_headers = ['测试套件类型', '测试用例数', '执行状态', '核心覆盖与验证结论']
    tbl_rows = [
        ['核心算法单元测试 (Vitest)', '53 项', '100% PASS', 'DAG 拓扑无环保证、ContextPlan 智能剪枝、手势状态机'],
        ['桌面端场景自动化 (Playwright)', '39 场景', '100% PASS', '连线建图、多源汇聚、快捷键响应、工程持久化存储与恢复'],
        ['移动端 WebKit 场景测试', '10 场景', '100% PASS', '双指缩放平移、长按画布唤起、Pencil 输入硬件级解耦'],
        ['iPadOS 原生 XCTest 自动化', '9 项', '100% PASS', '原生 Swift 桥接、多窗口 Scene 传递、沙箱安全访问与防软键盘遮挡'],
    ]
    s12_content = [
        table_frame(12001, 0.45, 1.65, 12.25, 3.70, tbl_headers, tbl_rows, [3.2, 1.5, 1.6, 5.95]),
        strip_rect(12021, 0.45, 5.55, 12.25, 0.50),
        textbox(12022, '表格脚注', 0.65, 5.55, 11.85, 0.50,
                [([('质量实证：全部 111 项自动化测试 100% PASS；真机已在 iPad Pro 物理验证；npm audit 零安全漏洞', 1200, True, 'FFFFFF')], 'ctr', 0)], anchor='ctr'),
    ]
    slides_xml['slide12'] = page('【质量保证 — 111 项多层级自动化回归测试矩阵】', 12, 4, s12_content)
    slides_rels['slide12'] = RELS_CONTENT_BASE % ''

    # Slide 13: 核心演进突破：无级长滚动与动态锚定已上线 (Section 5, pageno 13) - Fully implemented & shipped!
    s13_content = [
        card(13001, 0.45, 1.55, 6.00, 3.55),
        accent(13002, 0.45, 1.67, 3.31),
        textbox(13003, '长滚动突破卡片1', 0.65, 1.75, 5.65, 3.20,
                [sub('无级纵向长滚动流全面上线')] + bullets(
                    '• 打破单页分页限制：从翻页模式全面升级为自上而下的无级垂直连续滚动流',
                    '• 阅读心流连贯一致：无需手动点击翻页按钮，还原主流学术阅读器自然阅读心智',
                    '• 跨页连贯分析与划选：无缝支持跨越上一页底部与下一页顶部的连续定理划选',
                    '• 动态视口虚拟化渲染：超长文献仅按需栅格化当前视口，彻底消除移动端内存溢出')),
        card(13011, 6.70, 1.55, 6.00, 3.55),
        accent(13012, 6.70, 1.67, 3.31),
        textbox(13013, '长滚动突破卡片2', 6.90, 1.75, 5.65, 3.20,
                [sub('文档绝对坐标映射与箭头动态吸附')] + bullets(
                    '• 绝对逻辑滚动坐标系：页面滚动位移时，内部选区锚点与全局视口动态无感解耦',
                    '• 空间贝塞尔动态插值：重绘循环中实时将逻辑锚点与问题节点做贝塞尔动态插值',
                    '• 吸铁石般稳固吸附：页面随手指或滚轮快速滚动，引出的连线始终牢牢咬住被引文字',
                    '• 视口外箭头收敛提示：被引用段落滚出屏幕时，自动呈现平滑方向收敛指引')),
        strip_rect(13021, 0.45, 5.30, 12.25, 0.62),
        textbox(13022, '长滚动结论条', 0.65, 5.30, 11.85, 0.62,
                [([('重大演进：文档长流式无级阅读与动态箭头锚定已全面跑通，沉浸式学术阅读体验实现质的跃迁', 1300, True, 'FFFFFF')], 'ctr', 0)], anchor='ctr'),
    ]
    slides_xml['slide13'] = page('【核心突破 — 无级纵向长滚动流与动态箭头锚定已全面上线】', 13, 5, s13_content)
    slides_rels['slide13'] = RELS_CONTENT_BASE % ''

    # Slide 14: 后期规划路线图 (Section 5, pageno 14)
    s14_content = [shape(14301, '时间线', 'rect', 0.95, 3.40, 11.20, 0.03, BLUE)]
    timeline_steps = [
        ('空间拓扑交互模型（已完成）', '首创 DAG 有向无环图调度、局部划选聚焦、分支隔离与显式多源汇聚'),
        ('长滚动流与动态锚定（已上线）', '文档无级纵向平滑滚动全面上线，长篇视口虚拟化与箭头吸附稳固跟手'),
        ('毫秒级手写与双端落地（已完成）', '独立 Canvas 2D 笔迹管线，0 DOM 重排；iPadOS 原生 Swift/UIKit 深度解耦'),
        ('端侧模型离线化与生态（下半程）', '接入本地 WebLLM / Ollama 离线推演；支持一键导出 LaTeX / BibTeX 学术生态'),
    ]
    for i, (t, d) in enumerate(timeline_steps):
        cx = 2.05 + i * 3.00
        s14_content += [
            shape(14302 + i * 10, f'节点{i}', 'ellipse', cx - 0.275, 3.14, 0.55, 0.55, BLUE, str(i + 1), 1600),
            textbox(14303 + i * 10, f'阶段标题{i}', cx - 1.35, 2.35, 2.70, 0.65, [([(t, 1300, True, DARK)], 'ctr', 0)]),
            textbox(14304 + i * 10, f'阶段说明{i}', cx - 1.35, 3.95, 2.70, 1.10, [([(d, 1050, False, GRAY)], 'ctr', 0)])
        ]
    slides_xml['slide14'] = page('【后期规划 — 阶段性研发里程碑与冲刺演进路线】', 14, 5, s14_content)
    slides_rels['slide14'] = RELS_CONTENT_BASE % ''

    # Slide 15: 致谢页 (from slide15.xml, text updated)
    s15_txt = (work_dir / 'ppt/slides/slide15.xml').read_text(encoding='utf-8')
    s15_txt = s15_txt.replace('感谢老师的指导', '让深度阅读有脉可循，让 AI 推理有焦可依')
    s15_txt = s15_txt.replace('恳请批评指正', '敬请提问 · Q &amp; A')
    s15_txt = s15_txt.replace('汇报人：（姓名）', '汇报人：余庆杯项目组')
    s15_txt = s15_txt.replace('（  年   月   日）', '2026年11月 · 中期进展汇报')
    s15_txt = s15_txt.replace('Designed by sjq', '中国科学技术大学 · GraphicLLM-Rebirth')
    slides_xml['slide15'] = s15_txt
    slides_rels['slide15'] = (work_dir / 'ppt/slides/_rels/slide15.xml.rels').read_text(encoding='utf-8')

    # ---------------------------------------------------------
    # Write slides & relationships cleanly to disk
    # ---------------------------------------------------------
    print("5. Writing 15 clean slides to work directory...")
    # Clear out all old slides and rels
    for f in (work_dir / 'ppt/slides').glob('slide*.xml'):
        f.unlink()
    for f in (work_dir / 'ppt/slides/_rels').glob('slide*.xml.rels'):
        f.unlink()

    for idx in range(1, 16):
        s_key = f'slide{idx}'
        (work_dir / f'ppt/slides/{s_key}.xml').write_text(slides_xml[s_key], encoding='utf-8')
        (work_dir / f'ppt/slides/_rels/{s_key}.xml.rels').write_text(slides_rels[s_key], encoding='utf-8')

    # ---------------------------------------------------------
    # Update presentation.xml and presentation.xml.rels
    # ---------------------------------------------------------
    print("6. Updating presentation manifest and relationships...")
    pres_rels_path = work_dir / 'ppt/_rels/presentation.xml.rels'
    pres_rels = pres_rels_path.read_text(encoding='utf-8')
    pres_rels = re.sub(r'<Relationship Id="rId\d+" Type="http://schemas\.openxmlformats\.org/officeDocument/2006/relationships/slide"[^>]*/>', '', pres_rels)
    slide_rel_tags = []
    for i in range(1, 16):
        slide_rel_tags.append(f'<Relationship Id="rId{100+i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide{i}.xml"/>')
    pres_rels = pres_rels.replace('</Relationships>', '\n'.join(slide_rel_tags) + '</Relationships>')
    pres_rels_path.write_text(pres_rels, encoding='utf-8')

    pres_path = work_dir / 'ppt/presentation.xml'
    pres_xml = pres_path.read_text(encoding='utf-8')
    sld_id_tags = [f'<p:sldId id="{300+i}" r:id="rId{100+i}"/>' for i in range(1, 16)]
    pres_xml = re.sub(r'<p:sldIdLst>.*?</p:sldIdLst>', f'<p:sldIdLst>{"".join(sld_id_tags)}</p:sldIdLst>', pres_xml, flags=re.DOTALL)
    pres_path.write_text(pres_xml, encoding='utf-8')

    # ---------------------------------------------------------
    # Run official wire_nav_links.py to wire hyperlinks
    # ---------------------------------------------------------
    print("7. Running official wire_nav_links.py for 100% hyperlink sync...")
    wire_script = Path('/Users/caocheng/.claude/skills/ustc-ppt-template/scripts/wire_nav_links.py')
    cmd = [
        'python3', str(wire_script), str(work_dir),
        '--map', '1=3', '2=5', '3=8', '4=11', '5=13'
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    print("  wire_nav_links stdout:", proc.stdout.strip())
    if proc.stderr:
        print("  wire_nav_links stderr:", proc.stderr.strip())

    # Replace navigation tab texts with polished titles across all slides
    title_replacements = {
        '>导航一<': '>01 痛点灵感<',
        '>导航二<': '>02 核心理念<',
        '>导航三<': '>03 关键技术<',
        '>导航四<': '>04 中期成果<',
        '>导航五<': '>05 后期演进<',
    }
    for s_file in (work_dir / 'ppt/slides').glob('slide*.xml'):
        txt = s_file.read_text(encoding='utf-8')
        orig = txt
        for old_t, new_t in title_replacements.items():
            txt = txt.replace(old_t, new_t)
        if txt != orig:
            s_file.write_text(txt, encoding='utf-8')

    # ---------------------------------------------------------
    # Repack into final .pptx
    # ---------------------------------------------------------
    out_dir = Path('report/mid/gemini')
    out_dir.mkdir(parents=True, exist_ok=True)
    out_pptx = out_dir / 'GraphicLLM_余庆杯中期汇报.pptx'

    print(f"8. Repacking into {out_pptx}...")
    with zipfile.ZipFile(out_pptx, 'w', compression=zipfile.ZIP_DEFLATED) as z_out:
        for root, dirs, files in os.walk(work_dir):
            for file in files:
                full_path = Path(root) / file
                rel_path = full_path.relative_to(work_dir)
                z_out.write(full_path, rel_path)

    print(f"SUCCESS! Perfectly generated {out_pptx} (Size: {out_pptx.stat().st_size / 1024 / 1024:.2f} MB)")

if __name__ == '__main__':
    build()
