#!/usr/bin/env python3
"""Build the official USTC-themed midterm presentation deck (.pptx) for GraphicLLM.

Fast, robust, zero-backtracking implementation.
All features including continuous scrolling and dynamic arrow anchors are fully implemented and shipped.
"""

import os
import re
import shutil
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape
from PIL import Image

def update_shape_by_p_index(xml: str, shape_name: str, lines: list) -> str:
    """Find shape by cNvPr name without regex backtracking, replace each paragraph's text."""
    idx = xml.find(f'name="{shape_name}"')
    if idx == -1:
        return xml
    sp_start = xml.rfind('<p:sp', 0, idx)
    if sp_start == -1:
        sp_start = xml.rfind('<p:sp ', 0, idx)
    sp_end = xml.find('</p:sp>', idx) + len('</p:sp>')
    sp_xml = xml[sp_start:sp_end]

    ps = re.findall(r'<a:p\b[^>]*>.*?</a:p>', sp_xml, re.DOTALL)
    new_sp = sp_xml
    for p, line in zip(ps, lines):
        rpr_m = re.search(r'<a:rPr\b[^>]*>.*?</a:rPr>', p, re.DOTALL)
        rpr = rpr_m.group(0) if rpr_m else ''
        ppr_m = re.search(r'<a:pPr\b[^>]*>.*?</a:pPr>', p, re.DOTALL)
        ppr = ppr_m.group(0) if ppr_m else '<a:pPr/>'
        new_p = f'<a:p>{ppr}<a:r>{rpr}<a:t>{escape(line)}</a:t></a:r></a:p>'
        new_sp = new_sp.replace(p, new_p, 1)

    return xml[:sp_start] + new_sp + xml[sp_end:]

def update_slide_paragraphs(xml: str, mapping: list) -> str:
    """Replace paragraphs containing trigger text with new text, preserving styling."""
    def replacer(match):
        p_content = match.group(0)
        ts = re.findall(r'<a:t>([^<]+)</a:t>', p_content)
        full_text = ''.join(ts).strip()
        for trigger, new_text in mapping:
            if trigger in full_text:
                rpr = re.search(r'<a:rPr\b[^>]*>.*?</a:rPr>', p_content, re.DOTALL)
                rpr_str = rpr.group(0) if rpr else ''
                ppr_m = re.search(r'<a:pPr\b[^>]*>.*?</a:pPr>', p_content, re.DOTALL)
                ppr_str = ppr_m.group(0) if ppr_m else ''
                return f'<a:p>{ppr_str}<a:r>{rpr_str}<a:t>{escape(new_text)}</a:t></a:r></a:p>'
        return p_content
    return re.sub(r'<a:p\b[^>]*>.*?</a:p>', replacer, xml, flags=re.DOTALL)

def build_pptx():
    template_path = Path('/tmp/ustc_template.pptx')
    if not template_path.exists():
        raise FileNotFoundError(f"Template not found at {template_path}")

    build_dir = Path('/tmp/build_ustc_pptx')
    if build_dir.exists():
        shutil.rmtree(build_dir)
    build_dir.mkdir(parents=True)

    print("1. Unpacking template...")
    with zipfile.ZipFile(template_path, 'r') as z:
        z.extractall(build_dir)

    print("2. Replacing media assets...")
    canvas_img_path = Path('docs/assets/multiple-base-canvas.png')
    if canvas_img_path.exists():
        im = Image.open(canvas_img_path)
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
        out_media = build_dir / 'ppt/media/image21.png'
        im_resized.save(out_media, format='PNG')
        print("  Replaced image21.png with multiple-base-canvas.png")

    print("3. Updating slide XML text contents...")

    # Slide 1: Cover
    s1 = build_dir / 'ppt/slides/slide1.xml'
    s1_txt = update_slide_paragraphs(s1.read_text(encoding='utf-8'), [
        ('演示主标题', 'GraphicLLM'),
        ('副标题', '面向深度学习与科研阅读的拓扑图状 AI 交互环境'),
        ('姓名', '汇报人：余庆杯项目组'),
        ('年   月   日', '2026年11月 · 中期进展汇报'),
        ('sjq', '中国科学技术大学 · 余庆杯科技创新大赛'),
    ])
    s1.write_text(s1_txt, encoding='utf-8')

    # Slide 2: TOC
    s2 = build_dir / 'ppt/slides/slide2.xml'
    s2_txt = update_slide_paragraphs(s2.read_text(encoding='utf-8'), [
        ('章节一 标题', '痛点溯源与灵感'),
        ('章节二 标题', '核心理念与设计'),
        ('章节三 标题', '关键技术与壁垒'),
        ('章节四 标题', '中期成果与指标'),
        ('章节五 标题', '后期规划与演进'),
    ])
    s2.write_text(s2_txt, encoding='utf-8')

    # Transition Slides (slide3, slide11, slide12, slide13, slide14)
    for s_name, title in [
        ('slide3.xml', '【痛点溯源与灵感来源】'),
        ('slide11.xml', '【核心理念与空间图谱】'),
        ('slide12.xml', '【关键技术与工程壁垒】'),
        ('slide13.xml', '【中期成果与质量验证】'),
        ('slide14.xml', '【后期规划与演进路线】'),
    ]:
        p = build_dir / f'ppt/slides/{s_name}'
        txt = update_slide_paragraphs(p.read_text(encoding='utf-8'), [('本章标题', title)])
        p.write_text(txt, encoding='utf-8')

    # Slide 4: Content Slide (Part 1 内容: 痛点与灵感)
    s4 = build_dir / 'ppt/slides/slide4.xml'
    s4_txt = update_slide_paragraphs(s4.read_text(encoding='utf-8'), [
        ('内容页标题', '【立项背景 — 现有大模型辅助阅读的“交互死局”】'),
        ('逆可靠度分析', '痛点一：线性追加导致上下文膨胀与注意力稀释'),
        ('反求阈值', '• 追问导致会话历史无休止拉长，上下文膨胀且 Prompt 成本攀升'),
        ('正向分析关心', '• 远距离历史分散模型注意力（Attention Drift），频繁诱发幻觉'),
        ('MCS + Kriging', '• 巨幅聊天流中来回上下翻找，用户需付出沉重的回溯认知负荷'),
        ('主动学习 + IS', '• 缺乏精确局部锚定机制，无法针对论文特定定理或公式深入推演'),
        ('AK-IRs 的两条主线', '痛点二：侧边栏与多窗口割裂沉浸式阅读心流'),
        ('AK-IR1', '• 侧边栏空间局促，所有问题塞在一个会话中导致视线极度拥挤'),
        ('AK-IR2：SQP', '• 每次提问新开会话导致数十个标签页频繁切换，思路彻底断裂'),
        ('压到 N_IS', '• 传统文档插件多为单次划词翻译或简单解释，无法展开多轮推演'),
        ('算例 3', '• 跨文档或跨章节的多源论据无法交叉对比，知识呈现严重碎片化'),
        ('SQP → iMPP', '人类直觉'),
        ('定位 IS 中心', '做笔记/画导图习惯在空白处拉箭头'),
        ('生成 IS 池', '局部聚焦'),
        ('以 iMPP 为均值', '指哪打哪，锚定公式、图表与定理'),
        ('建初始 Kriging', '分支独立'),
        ('路径点直接复用', '多条推导并行展开，互不污染'),
        ('UIR 主动学习', '空间拓扑'),
        ('判停 U_IR ≥ 2', '从狭窄线性文本框进化至无限思维画布'),
        ('选 U_IR 最小的点', '核心启发：人脑思考本质是网状拓扑而非单一直线；交互环境应当还给人类最习惯的“图状思维展开空间”'),
    ])
    s4.write_text(s4_txt, encoding='utf-8')

    # Slide 5: 两栏图文页 (Part 2 内容: 空间画布全景)
    s5 = build_dir / 'ppt/slides/slide5.xml'
    s5_txt = update_slide_paragraphs(s5.read_text(encoding='utf-8'), [
        ('两栏图文页', '【空间画布 — 全景交互 · 多模态图谱 · 沉浸阅读】'),
        ('要点小标题', '空间拓扑交互架构'),
        ('第一条要点', '• 无限空间画布：支持平移、缩放与自适应布局，打破传统输入框'),
        ('第二条要点', '• 纵向无级长滚动：文档支持自上而下平滑滚动，无需手动翻页'),
        ('第三条要点', '• 动态箭头锚定：跨页滚动时箭头平滑稳定吸附，视口虚拟化渲染'),
        ('第四条要点', '• 本地优先离线可用：全部数据本地落盘，专属 .gllm 容器便携迁移'),
    ])
    s5.write_text(s5_txt, encoding='utf-8')

    # Slide 6: 三要点卡片页 (Part 2 内容: 三大核心交互)
    s6 = build_dir / 'ppt/slides/slide6.xml'
    s6_txt = update_slide_paragraphs(s6.read_text(encoding='utf-8'), [
        ('三要点卡片页', '【核心交互 — 局部聚焦 · 分支隔离 · 显式汇聚】'),
    ])
    s6_txt = update_shape_by_p_index(s6_txt, '卡片文本0', [
        '局部聚焦（Local Focus）',
        '• 划选文本、矩形框选或自由套索',
        '• 箭头从哪里出发，AI 就以哪里为焦点',
        '• 告别繁琐的复制粘贴，指哪打哪'
    ])
    s6_txt = update_shape_by_p_index(s6_txt, '卡片文本1', [
        '分支隔离（Sibling Exclusion）',
        '• 同一论点同时衍生多个独立追问分支',
        '• 各分支向上继承历史，同级彼此隔离',
        '• 杜绝无关上下文污染，消除模型幻觉'
    ])
    s6_txt = update_shape_by_p_index(s6_txt, '卡片文本2', [
        '显式汇聚（Joint Question）',
        '• 拖动两个不同来源箭头汇聚至新节点',
        '• 系统自动去重公共祖先，保留独立线索',
        '• 支撑跨章节论据整合与交叉逻辑推导'
    ])
    s6_txt = update_shape_by_p_index(s6_txt, '结论条文本', [
        '核心法则：让 AI 上下文流动严格跟随思考拓扑，空间语义与 Prompt 调度深度合一'
    ])
    s6.write_text(s6_txt, encoding='utf-8')

    # Slide 9: 关键技术架构页 (Part 3 内容: 技术壁垒)
    s9 = build_dir / 'ppt/slides/slide9.xml'
    s9_txt = update_slide_paragraphs(s9.read_text(encoding='utf-8'), [
        ('公式页', '【关键技术 — 原生渲染 · 双层笔迹 · 硬件解耦】'),
        ('高斯密度', 'Google PDFium WASM 独立 Worker 引擎'),
        ('判停准则', '毫秒级 Canvas 2D 笔迹管线（0 DOM重排）'),
        ('失效概率积分', 'iPadOS 原生 Swift/UIKit 硬件交互解耦'),
        ('渲染管线', '技术架构：WASM 离线多线程解析 + perfect-freehand 笔锋 + 物理防掌压误触'),
        ('公式不要拉伸', '底层突破：将学术复杂排版保真度与数位板/Apple Pencil 交互性能推至生产级标准'),
    ])
    s9.write_text(s9_txt, encoding='utf-8')

    # Slide 7: 数据展示页 (Part 4 内容: 中期指标)
    s7 = build_dir / 'ppt/slides/slide7.xml'
    s7_txt = update_slide_paragraphs(s7.read_text(encoding='utf-8'), [
        ('数据展示页', '【中期交付 — 双端闭环 · 全绿测试 · 零安全漏洞】'),
        ('87.5%', 'v0.4.3'),
        ('指标一名称', '当前稳定交付版本 (Build 7 双端落地)'),
        ('10⁴', '100%'),
        ('指标二名称', '自动化测试全绿通过率 (111/111 项测试)'),
        ('×3.2', '0 漏洞'),
        ('指标三名称', '生产依赖安全审计 (Zero Vulnerabilities)'),
    ])
    s7_txt = update_shape_by_p_index(s7_txt, '图表占位', [
        '【工程落地实证与双端验证体系】',
        '• 桌面端：macOS Apple Silicon 原生打包，完整通过沙箱离线烟雾测试与本地模型通信',
        '• 移动端：真实 iPad Pro (M4, iPadOS 27) 物理真机签名安装验证，原生软键盘自适应防遮挡',
        '• 文档流升级：无级连续纵向滚动全新上线，长文档视口虚拟化与箭头动态锚定全面跑通',
        '• 安全审计：npm audit 零已知漏洞（0 high / 0 mod / 0 low），API Key 纯内存暂存严防泄露'
    ])
    s7.write_text(s7_txt, encoding='utf-8')

    # Slide 10: 表格页 (Part 4 内容: 测试矩阵)
    s10 = build_dir / 'ppt/slides/slide10.xml'
    s10_txt = update_slide_paragraphs(s10.read_text(encoding='utf-8'), [
        ('表格页', '【质量保证 — 111项多层级自动化回归测试矩阵】'),
        ('表注示例', '注：全部 111 项自动化测试 100% PASS；真机已在 iPad Pro (M4) 物理安装验证；npm audit 零安全漏洞。'),
        ('对比项', '测试套件类型'),
        ('方案 A（示例）', '测试用例数'),
        ('方案 B（示例）', '执行状态'),
        ('备注', '核心覆盖与验证结论'),
        ('计算成本', '核心算法单元测试 (Vitest)'),
        ('10⁶ 次调用', '53 项'),
        ('10⁴ 次调用', '100% PASS'),
        ('低成本', 'DAG 拓扑无环、ContextPlan 剪枝、手势状态机'),
        ('适用场景', '桌面端场景自动化 (Playwright)'),
        ('通用', '39 场景'),
        ('小失效概率', '100% PASS'),
        ('示例文字', '连线建图、多源汇聚、快捷键响应、工程持久化'),
        ('精度', '移动端 WebKit 场景测试'),
        ('基准', '10 场景'),
        ('相当', '100% PASS'),
        ('实现难度', 'iPadOS 原生 XCTest 自动化'),
        ('低', '9 项'),
        ('中', '100% PASS'),
    ])
    s10.write_text(s10_txt, encoding='utf-8')

    # Slide 8: 流程时间线页 (Part 5 内容: 演进路线图)
    s8 = build_dir / 'ppt/slides/slide8.xml'
    s8_txt = update_slide_paragraphs(s8.read_text(encoding='utf-8'), [
        ('流程页', '【后期规划 — 阶段性研发里程碑与演进路线】'),
        ('阶段一', '空间拓扑图交互模型（已完成）'),
        ('阶段二', '长滚动流与动态锚定（已上线）'),
        ('阶段三', '毫秒级手写与双端落地（已完成）'),
        ('阶段四', '端侧模型离线化与生态（下半程）'),
    ])
    s8_txt = s8_txt.replace('阶段说明文字，替换为你的内容', '首创 DAG 有向无环图调度、局部划选聚焦、兄弟分支隔离与多源汇聚', 1)
    s8_txt = s8_txt.replace('阶段说明文字，替换为你的内容', '文档无级纵向平滑滚动全面上线，长篇视口虚拟化与箭头吸附稳固', 1)
    s8_txt = s8_txt.replace('阶段说明文字，替换为你的内容', '独立 Canvas 2D 笔迹管线，0 DOM 重排；iPadOS 原生 Swift/UIKit 深度解耦', 1)
    s8_txt = s8_txt.replace('阶段说明文字，替换为你的内容', '接入本地 WebLLM / Ollama 离线推演；支持一键导出 LaTeX / BibTeX 学术生态', 1)
    s8.write_text(s8_txt, encoding='utf-8')

    # Slide 15: 致谢
    s15 = build_dir / 'ppt/slides/slide15.xml'
    s15_txt = update_slide_paragraphs(s15.read_text(encoding='utf-8'), [
        ('感谢老师的指导', '感谢各位评委老师指导'),
        ('恳请批评指正', '敬请提问 · Q &amp; A'),
        ('姓名', '汇报人：余庆杯项目组'),
        ('年   月   日', '2026年11月 · 中期进展汇报'),
        ('sjq', '中国科学技术大学 · GraphicLLM-Rebirth'),
    ])
    s15.write_text(s15_txt, encoding='utf-8')

    # Update top navigation labels on all content slides
    for s_id in range(4, 11):
        s_path = build_dir / f'ppt/slides/slide{s_id}.xml'
        if s_path.exists():
            s_txt = s_path.read_text(encoding='utf-8')
            s_txt = s_txt.replace('>导航一<', '>01 痛点灵感<')
            s_txt = s_txt.replace('>导航二<', '>02 核心理念<')
            s_txt = s_txt.replace('>导航三<', '>03 关键技术<')
            s_txt = s_txt.replace('>导航四<', '>04 中期成果<')
            s_txt = s_txt.replace('>导航五<', '>05 后期演进<')
            s_path.write_text(s_txt, encoding='utf-8')

    # -------------------------------------------------------------
    # 4. Logical Reordering and Renumbering for 100% Hyperlink Sync
    # -------------------------------------------------------------
    print("4. Reordering slides into logical presentation sequence...")
    logical_sequence = [
        'slide1.xml',   # 1 Cover
        'slide2.xml',   # 2 TOC
        'slide3.xml',   # 3 Part 1 Transition
        'slide4.xml',   # 4 Part 1 Content
        'slide11.xml',  # 5 Part 2 Transition
        'slide6.xml',   # 6 Part 2 3-Cards
        'slide5.xml',   # 7 Part 2 2-Cols
        'slide12.xml',  # 8 Part 3 Transition
        'slide9.xml',   # 9 Part 3 Key-Tech
        'slide13.xml',  # 10 Part 4 Transition
        'slide7.xml',   # 11 Part 4 Metrics
        'slide10.xml',  # 12 Part 4 Test Table
        'slide14.xml',  # 13 Part 5 Transition
        'slide8.xml',   # 14 Part 5 Timeline
        'slide15.xml',  # 15 Thanks
    ]

    # Target page numbers for content slides
    s5_p = build_dir / 'ppt/slides/slide5.xml'
    s5_p.write_text(update_slide_paragraphs(s5_p.read_text(encoding='utf-8'), [('5 / 15', '7 / 15')]), encoding='utf-8')
    s7_p = build_dir / 'ppt/slides/slide7.xml'
    s7_p.write_text(update_slide_paragraphs(s7_p.read_text(encoding='utf-8'), [('7 / 15', '11 / 15')]), encoding='utf-8')
    s10_p = build_dir / 'ppt/slides/slide10.xml'
    s10_p.write_text(update_slide_paragraphs(s10_p.read_text(encoding='utf-8'), [('10 / 15', '12 / 15')]), encoding='utf-8')
    s8_p = build_dir / 'ppt/slides/slide8.xml'
    s8_p.write_text(update_slide_paragraphs(s8_p.read_text(encoding='utf-8'), [('8 / 15', '14 / 15')]), encoding='utf-8')

    temp_dir = build_dir / 'ppt/slides_temp'
    temp_dir.mkdir()
    temp_rels_dir = build_dir / 'ppt/slides_rels_temp'
    temp_rels_dir.mkdir()

    for idx, old_name in enumerate(logical_sequence, 1):
        old_slide = build_dir / f'ppt/slides/{old_name}'
        old_rel = build_dir / f'ppt/slides/_rels/{old_name}.rels'
        shutil.copy(old_slide, temp_dir / f'slide{idx}.xml')
        if old_rel.exists():
            shutil.copy(old_rel, temp_rels_dir / f'slide{idx}.xml.rels')

    for f in (build_dir / 'ppt/slides').glob('slide*.xml'):
        f.unlink()
    for f in (build_dir / 'ppt/slides/_rels').glob('slide*.xml.rels'):
        f.unlink()

    for idx in range(1, 16):
        shutil.copy(temp_dir / f'slide{idx}.xml', build_dir / f'ppt/slides/slide{idx}.xml')
        src_rel = temp_rels_dir / f'slide{idx}.xml.rels'
        if src_rel.exists():
            shutil.copy(src_rel, build_dir / f'ppt/slides/_rels/slide{idx}.xml.rels')

    shutil.rmtree(temp_dir)
    shutil.rmtree(temp_rels_dir)

    # -------------------------------------------------------------
    # 5. Wire Navigation Hyperlinks in XML & Rels
    # -------------------------------------------------------------
    print("5. Wiring hyperlinks for seamless WPS and PowerPoint navigation...")
    targets_map = {
        'Target="slide3.xml"': 'Target="slide3.xml"',
        'Target="slide11.xml"': 'Target="slide5.xml"',
        'Target="slide12.xml"': 'Target="slide8.xml"',
        'Target="slide13.xml"': 'Target="slide10.xml"',
        'Target="slide14.xml"': 'Target="slide13.xml"',
    }

    # In slide2.xml.rels (TOC):
    toc_rels_path = build_dir / 'ppt/slides/_rels/slide2.xml.rels'
    if toc_rels_path.exists():
        toc_rels = toc_rels_path.read_text(encoding='utf-8')
        for old_t, new_t in targets_map.items():
            toc_rels = toc_rels.replace(old_t, new_t)
        toc_rels_path.write_text(toc_rels, encoding='utf-8')

    # In all slide rels
    for s_idx in range(1, 16):
        s_rel = build_dir / f'ppt/slides/_rels/slide{s_idx}.xml.rels'
        if s_rel.exists():
            rel_txt = s_rel.read_text(encoding='utf-8')
            for old_t, new_t in targets_map.items():
                rel_txt = rel_txt.replace(old_t, new_t)
            s_rel.write_text(rel_txt, encoding='utf-8')

    # Update presentation.xml and presentation.xml.rels
    pres_rels_path = build_dir / 'ppt/_rels/presentation.xml.rels'
    pres_rels = pres_rels_path.read_text(encoding='utf-8')
    pres_rels = re.sub(r'<Relationship Id="rId\d+" Type="http://schemas\.openxmlformats\.org/officeDocument/2006/relationships/slide"[^>]*/>', '', pres_rels)
    slide_rel_tags = []
    for i in range(1, 16):
        slide_rel_tags.append(f'<Relationship Id="rIdSlide{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide{i}.xml"/>')
    pres_rels = pres_rels.replace('</Relationships>', '\n'.join(slide_rel_tags) + '</Relationships>')
    pres_rels_path.write_text(pres_rels, encoding='utf-8')

    pres_path = build_dir / 'ppt/presentation.xml'
    pres_xml = pres_path.read_text(encoding='utf-8')
    sld_id_tags = [f'<p:sldId id="{300+i}" r:id="rIdSlide{i}"/>' for i in range(1, 16)]
    pres_xml = re.sub(r'<p:sldIdLst>.*?</p:sldIdLst>', f'<p:sldIdLst>{"".join(sld_id_tags)}</p:sldIdLst>', pres_xml, flags=re.DOTALL)
    pres_path.write_text(pres_xml, encoding='utf-8')

    # -------------------------------------------------------------
    # 6. Repack into final .pptx
    # -------------------------------------------------------------
    out_dir = Path('report/mid/gemini')
    out_dir.mkdir(parents=True, exist_ok=True)
    out_pptx = out_dir / 'GraphicLLM_余庆杯中期汇报.pptx'

    print(f"6. Repacking into {out_pptx}...")
    with zipfile.ZipFile(out_pptx, 'w', compression=zipfile.ZIP_DEFLATED) as z_out:
        for root, dirs, files in os.walk(build_dir):
            for file in files:
                full_path = Path(root) / file
                rel_path = full_path.relative_to(build_dir)
                z_out.write(full_path, rel_path)

    print(f"DONE! Generated {out_pptx} (Size: {out_pptx.stat().st_size / 1024 / 1024:.2f} MB)")

if __name__ == '__main__':
    build_pptx()
