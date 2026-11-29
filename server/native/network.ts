import { lookup } from 'node:dns';
import type { LookupFunction } from 'node:net';
import { Agent, setGlobalDispatcher } from 'undici';
import { isPublicAddress } from '../security';

/** Validate the address actually used by each new socket, closing the DNS
 * rebinding gap between the public DoH check and Node's connection lookup. */
export const publicLookup:LookupFunction=(hostname,options,callback)=>{
  lookup(hostname,{all:true,family:options.family||0},(error,addresses)=>{
    if(error){callback(error,'',0);return;}
    if(!addresses.length||addresses.some(entry=>!isPublicAddress(entry.address))){
      callback(Object.assign(new Error('Non-public destination blocked'),{code:'EACCES'}),'',0);return;
    }
    if(options.all)callback(null,addresses);
    else callback(null,addresses[0].address,addresses[0].family);
  });
};
export function installPublicNetwork(){
  const agent=new Agent({connect:{lookup:publicLookup}});
  setGlobalDispatcher(agent);
  return agent;
}
