import { mediaIdsIn } from '../../src/cms/content-workflow.service';

describe('content media references', () => {
  it('finds library media in markdown bodies, once each', () => {
    const a = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const b = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    expect(mediaIdsIn(`![x](/media/${a}) and <video src="/api/v1/public/media/${b}">`, `again /media/${a.toUpperCase()}`).sort()).toEqual([a, b].sort());
    expect(mediaIdsIn('no media here /media/not-an-id', null, undefined)).toEqual([]);
  });
});
