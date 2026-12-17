// Imported month plans are addressed by their stored period, never filename.
// This is a historical record, not a newly supported planning horizon.
export const isHistoricalMonth=key=>typeof key==='string'&&/^month:\d{4}-(0[1-9]|1[0-2])$/.test(key);
export const GLOBAL_BOARD_ID='sloy-vault-kanban';
export const globalBoardPath=projects=>projects.replace(/\/$/,'')+'/Sloy Global Kanban.md';
