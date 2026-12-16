import { normalizeCourse } from '../src/shared/normalize'
import type { CourseSection, RawCourseDetails, RawCourseRecord } from '../src/shared/types'
import search from './fixtures/search.json'
import details from './fixtures/11610123-04.json'

// 静态排课样例，教师、班级和实时人数均留空。
export const sampleRecord: RawCourseRecord = search.records[0]
export const sampleDetails: RawCourseDetails = details

export function sampleCourse(): CourseSection {
  return normalizeCourse(sampleRecord, sampleDetails)
}
