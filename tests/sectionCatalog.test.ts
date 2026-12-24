import { describe, expect, it } from 'vitest'
import { courseChoices, findCourseChoices, matchCatalog, plannedSections } from '../src/shared/sectionCatalog'
import type { StudyCourse } from '../src/shared/studyPlan'
import type { CourseSection, Semester, TrainingPlan } from '../src/shared/types'
import { sampleCourse } from './fixtures'

const term = '2098-2099学年秋'
const local: Semester = {
  zxjxjhh: '2098-2099-1-1', zxjxjhm: term, total_courses: 1, synced_at: '', is_current: true
}
const sports: StudyCourse = {
  kch: '001003', kcm: '体育（三）', xf: 1, kind: '必修', attribute: '必修', status: null, groups: [], conflict: false
}

function section(kch: string, kcm: string, patch: Partial<CourseSection> = {}): CourseSection {
  return { ...sampleCourse(), zxjxjhh: local.zxjxjhh, kch, kcm, xf: 1, kxh: '01', ...patch }
}

describe('培养方案与开课班次', () => {
  it('按课程主名找出本学期可替换的不同课号，合并班次，保留真实学分，未经选择不自动替换', () => {
    const name = '概率论与数理统计'
    const plan = { ...sports, kch: '007', kcm: name + 'C' }
    const first = section('008', name, { xf: 3 })
    const all = [
      first, first, { ...first, kxh: '02' }, section('009', '应用' + name + 'B', { xf: 4 }),
      section('010', name, { zxjxjhh: '其他学期' }), section('011', '代数')
    ]
    const choices = courseChoices(local.zxjxjhh, all)
    expect(findCourseChoices(choices, plan.kcm)).toMatchObject([
      { kch: '008', xf: 3, count: 2 }, { kch: '009', xf: 4, count: 1 }
    ])
    expect(findCourseChoices(choices, '００９').map(c => c.kch)).toEqual(['009'])
    const { groups, aliases, unmatched } = matchCatalog(local, term, [plan], all)
    expect(unmatched.has(plan.kch)).toBe(true)
    expect(groups.has(plan.kch)).toBe(false)
    expect(aliases.size).toBe(0)
  })

  it('工作台只列当前开课且在整份方案中的教学班，保留补修课、已通过课程、未指定学期和体育分项', () => {
    const base = { kch: '001', kcm: '写作', xf: 2, attribute: null, groupId: '1', status: null }
    const plan: TrainingPlan = {
      name: '示例', groups: [], termMinimums: [], reportedCredits: null, reportedCourseCount: null,
      courses: [
        { ...base, termName: term, status: '已修读及格' },
        { ...base, kch: '002', termName: '2097-2098学年春', status: '已修读未及格' },
        { ...base, kch: '003', termName: null },
        { ...base, ...sports, termName: term }
      ],
      guidance: { requiredCredits: null, terms: [{
        zxjxjhh: local.zxjxjhh, zxjxjhm: term, studyCount: null, studyCredits: null,
        courses: [base, { ...base, kch: '004' }]
      }] }
    }
    const included = [
      section('001', '写作'), section('002', '写作'), section('001', '写作', { kxh: '1' }),
      section('003', '写作'), section('004', '写作'), section('001003S01', '体育（三）足球')
    ]
    expect(plannedSections(local.zxjxjhh, plan, [
      section('1', '写作'), section('001', '写作', { zxjxjhh: '2098-2099-2-1' }),
      ...included, { ...included[0] }, section('001003S02', '体育（二）足球')
    ])).toEqual(included)
    expect(plannedSections(local.zxjxjhh, { ...plan, courses: [], guidance: null }, included)).toEqual([])
  })

  it('未知学期、无课程库、学期不符或编号与名称矛盾时不提供班次或近似名提示', () => {
    const all = [section(sports.kch, sports.kcm), section('001003S01', '体育（三）足球')]
    for (const [semester, target, status] of [
      [null, term, 'missing'], [local, '', 'unspecified'], [local, '暑期', 'different'],
      [local, '2098-2099学年春', 'different'], [{ ...local, zxjxjhm: '2098-2099学年春' }, term, 'different'],
      [{ ...local, zxjxjhh: '2098-2099-2-1' }, term, 'different']
    ] as const) {
      expect(matchCatalog(semester, target, [sports], all)).toEqual({
        status, groups: new Map(), aliases: new Map(), unmatched: new Set()
      })
    }
  })

  it('合并规范学期名称，保留全校课程及前导零，同班次去重并过滤外学期', () => {
    const first = section('001', '课程甲')
    const second = section('001', '课程甲', { kxh: '1' })
    const other = section('1', '课程乙')
    const catalog = matchCatalog(local, '2098-2099学年第一学期', [{ ...sports, kch: '001' }], [
      first, { ...first }, other, second, section('   ', '空号'), section('A', '课程丙', { zxjxjhh: '2098-2099-2-1' })
    ])
    expect(catalog.status).toBe('ready')
    expect(catalog.groups).toEqual(new Map([['001', [first, second]], ['1', [other]]]))
    expect(catalog.groups.get('001')?.[0]).toBe(first)
    expect(matchCatalog({ ...local, zxjxjhm: '未知' }, term, [], [first]).status).toBe('ready')
  })

  it('将体育分项归到母号且保留原始课程号、班次号和对象引用', () => {
    const football = section('001003S01', '体育（三）足球')
    const rowing = section('001003S24', '体育 (三) 划船', { kxh: '09' })
    const { groups, aliases, unmatched } = matchCatalog(local, term, [sports], [football, rowing])
    expect([...groups.keys()]).toEqual([sports.kch])
    expect(groups.get(sports.kch)?.[0]).toBe(football)
    expect(groups.get(sports.kch)?.[1]).toBe(rowing)
    expect(rowing).toMatchObject({ kch: '001003S24', kxh: '09' })
    expect(aliases).toEqual(new Map([['001003S01', sports.kch], ['001003S24', sports.kch]]))
    expect(unmatched.size).toBe(0)
  })

  it('有母号直接开课或独立子课程时优先原号，子号内学分不一致也不合并', () => {
    const direct = section(sports.kch, sports.kcm)
    const child = section('001003S01', '体育（三）足球')
    for (const [rows, all] of [
      [[sports], [child, direct]],
      [[sports, { ...sports, kch: child.kch }], [child]],
      [[sports], [child, { ...child, kxh: '02', xf: 2 }]]
    ] as const) {
      const result = matchCatalog(local, term, rows, all)
      expect(result.aliases.size).toBe(0)
      expect(result.groups.get(child.kch)?.[0]).toBe(child)
    }
  })

  it('拒绝从普通课程、异常后缀、项目缺失、体育学期或学分不符的子号推断母号', () => {
    const all = [
      section('00S01', '美术（三）雕塑'), section('001003S1', '体育（三）足球'),
      section('001003S02', '体育（三）'), section('001003S03', '体育（二）舞蹈'),
      section('001003S04', '体育（三）舞蹈', { xf: 2 })
    ]
    const result = matchCatalog(local, term, [sports, { ...sports, kch: '00', kcm: '美术（三）' }], all)
    expect(result.aliases.size).toBe(0)
    expect(result.groups.size).toBe(all.length)
  })

  it('同名和近似名只提示核对，找不到开课或有直接同号时不提示', () => {
    const rows = ['创新创业思维训练C2', '天文观测', '光学实验', '写作', '体育（一）']
      .map((kcm, i) => ({ ...sports, kch: String(i), kcm }))
    const all = [
      section('A', '创新创业思维训练'), section('B', '天文观测'), section('C', '光学实验A'),
      section('4', '体育(一)'), section('D', '写作', { zxjxjhh: '2098-2099-2-1' })
    ]
    const result = matchCatalog(local, term, rows, all)
    expect(result.unmatched).toEqual(new Set(['0', '1', '2']))
    expect([...result.groups.keys()]).toEqual(['A', 'B', 'C', '4'])
  })
})
