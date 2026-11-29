import { afterEach,expect,it,vi } from 'vitest';
vi.mock('node:dns',()=>({lookup:vi.fn()}));
import { lookup } from 'node:dns';
import { publicLookup } from '../server/native/network';
afterEach(()=>vi.resetAllMocks());
it.each(['127.0.0.1','10.0.0.1','169.254.169.254','::1'])('blocks rebinding to %s during the actual socket lookup',async(address)=>{
  vi.mocked(lookup).mockImplementation(((_host:any,_options:any,callback:any)=>callback(null,[{address:'8.8.8.8',family:4},{address,family:address.includes(':')?6:4}])) as typeof lookup);
  const callback=vi.fn();publicLookup('relay.example',{all:true},callback);
  expect(callback.mock.calls[0][0]).toMatchObject({code:'EACCES'});
});
it('passes only validated public addresses to Node for connection',()=>{
  const addresses=[{address:'8.8.8.8',family:4}];
  vi.mocked(lookup).mockImplementation(((_host:any,_options:any,callback:any)=>callback(null,addresses)) as typeof lookup);
  const callback=vi.fn();publicLookup('relay.example',{all:true},callback);expect(callback).toHaveBeenCalledWith(null,addresses);
  callback.mockClear();publicLookup('relay.example',{},callback);expect(callback).toHaveBeenCalledWith(null,'8.8.8.8',4);
});
