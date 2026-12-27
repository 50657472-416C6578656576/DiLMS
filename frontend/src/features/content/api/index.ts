import { api, read, type Read } from '../../../shared/api/client';
export type Room =
  Read<'/api/v2/lessons/{lesson_id}/room'> | Read<'/api/v2/lessons/{lesson_id}/preview'>;
export type Teacher = Extract<Room, { role: 'teacher' }>;
export type Block = Teacher['blocks'][number];
export function context({ lesson }: Teacher) {
  return {
    lesson_id: lesson.id,
    lesson_version: lesson.version,
    expected_version: lesson.material_version,
  };
}
export function identify(room: Teacher, block: Block) {
  return {
    ...context(room),
    material_id: room.lesson.material_id,
    previous_visible: block.visible,
    expected_version: block.version,
  };
}
export function snapshot({ id, revision_id, version }: Block) {
  return { id, revision_id, version };
}
export function getRoom(lesson_id: number, preview: boolean, signal: AbortSignal): Promise<Room> {
  const init = { params: { path: { lesson_id } }, signal };
  return preview
    ? read(api.GET('/api/v2/lessons/{lesson_id}/preview', init))
    : read(api.GET('/api/v2/lessons/{lesson_id}/room', init));
}
