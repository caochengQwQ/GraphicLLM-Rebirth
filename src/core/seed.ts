import { makeCanvas, makeNode, uid, type Workspace } from './types';

export function initialWorkspace(): Workspace {
  const canvas = makeCanvas('阅读与探索');
  const paper = makeNode('document', { x: 64, y: 100 }, '让问题跟随你的思考');
  paper.width = 440;
  paper.height = 420;
  paper.content =
    '# 阅读，是一场有方向的探索\n\n阅读一篇文章时，我们往往同时产生许多问题。一个概念需要解释，一个观点值得质疑，另一个细节又引出了新的联想。\n\n## 从局部开始，带着背景前行\n\n选中内容决定问题的焦点，上游讨论提供理解它所需的背景。每条分支可以独立展开，只有在你主动连接时，它们才会汇合。\n\n空间布局帮助组织思考，但位置不决定上下文。移动、折叠和归档，只改变你看到什么，不改变已有的引用关系。\n\n## 试试看\n\n选中上面的一句话，拖动出现的箭头到空白处。你也可以从窗口右侧的圆点拖出整篇引用。';
  const chat = makeNode('conversation', { x: 64, y: 575 }, '已有对话 · 阅读策略');
  chat.width = 440;
  chat.height = 300;
  chat.content =
    '**我：** 如何避免读着读着偏离问题？\n\n**AI：** 先明确阅读目标，再把临时疑问单独记下。沿着一个问题逐步深入，等线索充分后，再把相关分支连接起来。\n\n**我：** 那些暂时不需要的探索呢？\n\n**AI：** 可以先归档，让视线回到主线上。需要时再找回来。';
  const question = makeNode('question', { x: 665, y: 160 }, '为什么让分支保持独立？');
  question.question = question.title;
  question.answer =
    '独立分支让每个问题保留清晰的来路。\n\n- **共享背景**：从同一篇文章出发，不需要重复介绍背景。\n- **独立展开**：一个分支中的猜想，不会悄悄混入另一个分支。\n- **主动汇合**：想比较两个观点时，再把它们连到同一个新问题。\n\n试着把另一个来源的箭头拖到这里，再点击空白画布，放置一个联合追问。';
  question.status = 'answered';
  question.answerMode = 'demo';
  question.height = 385;
  question.references = [
    {
      id: uid(),
      sourceId: paper.id,
      selection: { kind: 'text', quote: '每条分支可以独立展开，只有在你主动连接时，它们才会汇合。' },
    },
  ];
  canvas.nodes = [paper, chat, question];
  return {
    version: 1,
    activeCanvasId: canvas.id,
    canvases: [canvas],
    openCanvasIds: [canvas.id],
    closedTabs: [],
    provider: { mode: 'demo', protocol: 'responses', baseUrl: 'https://api.openai.com/v1', model: '' },
  };
}
