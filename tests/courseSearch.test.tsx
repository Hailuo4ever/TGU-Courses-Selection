import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Planner } from '../src/renderer/src/Planner'
import type { TrainingPlan } from '../src/shared/types'
import { sampleCourse } from './fixtures'

const outside = { ...sampleCourse(), kch: '01', kcm: '概率论与数理统计' }
const planned = { ...outside, kch: '02', kcm: outside.kcm + 'C' }
const term = outside.zxjxjhh
const plan: TrainingPlan = {
  name: '示例', groups: [], termMinimums: [], reportedCredits: null, reportedCourseCount: null, guidance: null,
  courses: [{ kch: planned.kch, kcm: planned.kcm, xf: 3, termName: null, attribute: null, groupId: '1', status: null }]
}

function workspace(authenticated: boolean, currentTerm: string | null, training: TrainingPlan | null) {
  const data = {
    semester: { zxjxjhh: term, zxjxjhm: '', total_courses: 2, synced_at: '', is_current: true },
    courses: [outside, planned, { ...outside, kch: '03', zxjxjhh: 'old' }],
    plans: [], plan: null, bells: [], dictionaries: [], items: []
  }
  return renderToStaticMarkup(<Planner data={data} access={{ authenticated, currentTerm, onSetup: vi.fn() }}
    training={training} pending={null} changePlan={vi.fn()} managePlan={vi.fn()} saveFailed={false} />)
}

describe('工作台课程范围', () => {
  it('本学期全部教学班默认可见，方案内同号班置前，近似名展示各自课号', () => {
    const html = workspace(true, term, plan)
    expect(html.match(/data-course="[^"]+"/g)).toEqual(['data-course="02-04"', 'data-course="01-04"'])
    expect(html).toContain('<code>02 - 04</code>')
    expect(html).toContain('<code>01 - 04</code>')
    expect(html).toContain('name="plannedOnly"')
    expect(html).not.toMatch(/<input[^>]*name="plannedOnly"[^>]*checked/)
  })

  it('无方案时仍显示本学期班次，未登录、未选择或学期不一致时不显示', () => {
    const html = workspace(true, term, null)
    expect(html.match(/data-course="[^"]+"/g)).toEqual(['data-course="01-04"', 'data-course="02-04"'])
    expect(html).not.toContain('name="plannedOnly"')
    expect(workspace(false, term, plan)).not.toContain('data-course=')
    expect(workspace(true, null, plan)).not.toContain('data-course=')
    expect(workspace(true, 'old', plan)).not.toContain('data-course=')
  })
})
