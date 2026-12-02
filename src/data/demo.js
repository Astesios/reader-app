import { db } from '../storage/db.js'
import { now } from '../storage/repo.js'

/** 设计稿中的示例书目（书名、作者、进度与设计稿一致）。 */
const DEMO_BOOKS = [
  {
    id: 'demo-changye',
    order: 0,
    title: '长夜余火',
    author: '爱潜水的乌贼',
    kind: '科幻 · 废土',
    status: 'reading',
    progress: 0.38,
    currentChapter: 4,
    currentChapterTitle: '第二卷 · 雨夜',
    coverBg: 'linear-gradient(158deg, #6f4634 0%, #a4714f 46%, #c08a63 100%)',
    chapters: 12
  },
  {
    id: 'demo-daogui',
    order: 1,
    title: '道诡异仙',
    author: '狐尾的笔',
    kind: '玄幻 · 志怪',
    status: 'reading',
    progress: 0.72,
    currentChapter: 8,
    currentChapterTitle: '第八章 · 白塔',
    coverBg: 'linear-gradient(158deg, #2e4a3e 0%, #496b58 48%, #7c9a7c 100%)',
    chapters: 11
  },
  {
    id: 'demo-shenhai',
    order: 2,
    title: '深海余烬',
    author: '远瞳',
    kind: '奇幻 · 航海',
    status: 'reading',
    progress: 0.21,
    currentChapter: 3,
    currentChapterTitle: '第三章 · 无光之海',
    coverBg: 'linear-gradient(158deg, #37415c 0%, #5d6a84 46%, #96a0b0 100%)',
    chapters: 14
  },
  {
    id: 'demo-shuye',
    order: 3,
    title: '术夜',
    author: '凛冬',
    kind: '悬疑 · 都市',
    status: 'reading',
    progress: 0.06,
    currentChapter: 1,
    currentChapterTitle: '第一章 · 停电之后',
    coverBg: 'linear-gradient(158deg, #5a4638 0%, #7d5f49 48%, #a98263 100%)',
    chapters: 9
  },
  {
    id: 'demo-maowo',
    order: 4,
    title: '冒我',
    author: '白鹿',
    kind: '科幻 · 意识',
    status: 'reading',
    progress: 0.12,
    currentChapter: 2,
    currentChapterTitle: '第二章 · 第二个我',
    coverBg: 'linear-gradient(158deg, #53405f 0%, #6f5680 46%, #9c81a8 100%)',
    chapters: 10
  },
  {
    id: 'demo-li',
    order: 5,
    title: '黎',
    author: '山月',
    kind: '文学 · 乡土',
    status: 'reading',
    progress: 0.03,
    currentChapter: 1,
    currentChapterTitle: '第一章 · 天亮以前',
    coverBg: 'linear-gradient(158deg, #47543d 0%, #6c7a55 48%, #99a473 100%)',
    chapters: 8
  }
]

const PARAGRAPHS = [
  '雨是在傍晚落下来的。先是几滴，敲在窗沿上，像有人用指节试探着叩门；后来便密了，连成一片，把整条街都泡进灰蒙蒙的水汽里。',
  '他把书翻到夹着书签的那一页，纸页有些潮，边角微微卷起。灯光落在字上，字便有了温度。',
  '很多年以后他仍然记得那个下午：房间里很安静，只有翻页的声音，和远处隐约传来的、像潮水一样的车流声。',
  '时间在这样的时刻会变得很慢。慢到你可以听见自己的呼吸，慢到一页纸读完，天光已经换了一种颜色。',
  '故事里的人也在赶路。他们穿过荒原、穿过城市、穿过那些被遗忘的站台，去寻找一个也许并不存在的地方。',
  '她说过，阅读是把自己借给另一个人一段时间。借出去的部分，回来时会带上别人的体温。',
  '窗外的树影被路灯拉长，又缩短，反复几次，夜就深了。',
  '合上书的时候，他忽然意识到，自己已经很久没有这样完整地读完一个章节了。',
  '风从半开的窗缝里挤进来，掀动书页，发出细碎的响声，像是故事在替人叹气。',
  '他起身去倒水，杯子碰到桌角，发出轻轻的一声。回来时，书还摊在原来的位置，像一只没有合拢的手。',
  '第二天醒来，雨停了。窗玻璃上留着水痕，一道一道，像谁在上面写了一半的字。',
  '他把书塞进包里，出门。楼道里很暗，脚步声在墙壁之间来回碰撞，最后被楼下的光吞掉。'
]

function chapterText(book, index) {
  const start = (index * 3 + book.title.length) % PARAGRAPHS.length
  const paras = []
  for (let i = 0; i < 9; i++) {
    paras.push(PARAGRAPHS[(start + i) % PARAGRAPHS.length])
  }
  return paras.join('\n')
}

function chapterTitle(book, index) {
  const names = ['雨夜', '旧书', '灯下', '远行', '回声', '空屋', '潮汐', '白塔', '归途', '长夜', '清晨', '余烬', '渡口', '无声']
  return `第 ${index + 1} 章 · ${names[(index + book.title.length) % names.length]}`
}

/** 首次启动时植入示例书目，便于立即体验排版与书架。 */
export async function ensureDemoLibrary() {
  const count = await db.books.count()
  if (count > 0) return false
  const stamp = now()
  await db.transaction('rw', [db.books, db.chapters, db.readingProgress], async () => {
    for (const b of DEMO_BOOKS) {
      const chapters = []
      for (let i = 0; i < b.chapters; i++) {
        chapters.push({
          id: `${b.id}:${i}`,
          bookId: b.id,
          index: i,
          title: chapterTitle(b, i),
          content: chapterText(b, i),
          source: 'demo',
          cachedAt: stamp
        })
      }
      await db.books.put({
        id: b.id,
        title: b.title,
        author: b.author,
        kind: b.kind,
        status: b.status,
        progress: b.progress,
        currentChapter: b.currentChapter,
        currentChapterTitle: b.currentChapterTitle,
        coverBg: b.coverBg,
        totalChapters: b.chapters,
        toc: chapters.map((c, i) => ({ index: i, title: c.title })),
        sourceId: null,
        origin: 'demo',
        createdAt: stamp,
        updatedAt: stamp,
        lastReadAt: stamp - (b.order || 0) * 3600000
      })
      await db.chapters.bulkPut(chapters)
      await db.readingProgress.put({
        bookId: b.id,
        chapterIndex: b.currentChapter,
        chapterTitle: b.currentChapterTitle,
        percent: b.progress,
        page: 0,
        updatedAt: stamp
      })
    }
  })
  return true
}
