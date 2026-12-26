'use strict';
/* Loopback-only HTTP fixtures. These emulate common representations with node:http.
   They do not install or claim to exercise any actual framework implementation. */
const http = require('node:http');
const plain = {
  endpoint: '/api/contacts', get: '/api/contacts', observed: true,
  detail: true, location: true, layout: 'flat', dom: ['name', 'email', 'city'],
  envelope: 'array', method: 'json', type: 'application/json', seed: 0, limit: 0
};
const api = {
  'postgrest-bare-total': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts',envelope:'postgrest',location:false,response:'array',total:true},
  'postgrest-columns-alias': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email,city',envelope:'postgrest',location:false,response:'array',total:true,limit:1,latest:true},
  'query-fields': {get:'/api/contacts?fields=id,name,email,city',strict:true},
  'query-sort': {get:'/api/contacts?sort=-createdAt',strict:true},
  'query-ordering': {endpoint:'/api/contacts/',get:'/api/contacts/?ordering=-created_at',strict:true,envelope:'drf'},
  'query-jsonapi-fieldset': {envelope:'jsonapi',layout:'jsonapi',method:'jsonapi',type:'application/vnd.api+json',get:'/api/contacts?fields%5Bcontacts%5D=name,email,city',strict:true},
  'query-jsonapi-include': {envelope:'jsonapi',layout:'jsonapi',method:'jsonapi',type:'application/vnd.api+json',get:'/api/contacts?include=address',strict:true},
  'wp-total': {nav:'wp-total',limit:1,latest:true},
  'x-pagination': {nav:'x-pagination',limit:1,latest:true},
  'content-range-items': {nav:'content-range-items',limit:1,latest:true},
  'headers-count': {nav:'header-total',limit:1,latest:true},
  'datatables': {envelope:'datatables',limit:1,latest:true},
  'datatables-filtered': {envelope:'datatables-filtered',limit:1,latest:true},
  'mongoose': {envelope:'mongoose',limit:1,latest:true},
  'mongoose-no-next': {envelope:'mongoose-min',limit:1,latest:true},
  'result-metadata': {envelope:'result-meta',limit:1,latest:true},
  'pagination-has-more': {envelope:'pagination-more',limit:1,latest:true},
  'paging-has-more': {envelope:'paging-more',limit:1,latest:true},
  'paging-has-next': {envelope:'paging-has-next',limit:1,latest:true},
  'metadata-next-page-token': {envelope:'meta-token',limit:1,latest:true},
  'page-info-next-page': {envelope:'pageinfo-next',limit:1,latest:true},
  'laravel-uncapped': {envelope:'laravel',nav:'basic',limit:25,latest:true},
  'spring-uncapped': {envelope:'spring',limit:25,latest:true},
  'asp-uncapped': {envelope:'items-paged',limit:25,latest:true},
  'meta-uncapped': {envelope:'meta-pagination',limit:25,latest:true},
  'spring-two-pages': {envelope:'spring',limit:2,seed:2},
  'contact-list-meta': {envelope:'contactmeta',limit:1,latest:true},
  'public-org-city': {layout:'other-city',otherKey:'organization'},
  'public-org-city-id': {layout:'other-city-id',otherKey:'company'},
  'office-city': {layout:'other-city',otherKey:'office'},
  'branch-city': {layout:'other-city',otherKey:'branch'},
  'supplier-city': {layout:'other-city',otherKey:'supplier'},
  'team-city': {layout:'other-city',otherKey:'team'},
  'event-city': {layout:'other-city',otherKey:'event'},
  'employer-city': {layout:'other-city',otherKey:'employer'},
  'parent-city': {layout:'other-city',otherKey:'parent'},
  'org-home-and-city': {layout:'org-home-city',capture:true},
  'home-city-simple': {layout:'home-city-only'},
  'address-home-city': {layout:'address-home-city'},
  'company-city-disambiguated': {layout:'company-mixed',dom:['name','email','company[city]'],method:'company'},
  'join-full': {layout:'hidden',detailFull:true,response:'id'},
  'join-id-string': {layout:'hidden',detailFull:true,response:'id',identity:'string'},
  'join-list-no-id': {layout:'hidden-no-id',detailFull:true,response:'id'},
  'join-detail-no-id': {layout:'hidden',detailFull:true,response:'id',identity:'absent'},
  'join-detail-conflict': {layout:'hidden',detailFull:true,response:'id',identity:'other'},
  'join-list-name': {layout:'name-only',detailFull:true,response:'id'},
  'join-quiet-other-record': {layout:'hidden',detailFull:true,response:'id',identity:'other-echo',capture:true},
  'join-stale-detail': {layout:'hidden',detailFull:true,response:'id',identity:'stale',capture:true},
  'join-filtered-list': {layout:'hidden',detailFull:true,response:'id',get:'/api/contacts?active=true',strict:true,prune:true},
  'join-hidden-duplicate': {layout:'hidden',detailFull:true,response:'id',get:'/api/contacts',envelope:'capsule',limit:1,latest:true},
  'postgrest-read-projection': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email,city',envelope:'postgrest',location:false,response:'array',total:true,strict:true},
  'postgrest-read-all': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=*',envelope:'postgrest',location:false,response:'array',total:true,strict:true},
  'postgrest-read-order': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email,city&order=id.desc',envelope:'postgrest',location:false,response:'array',total:true,strict:true},
  'postgrest-read-filter': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email,city&active=eq.true',envelope:'postgrest',location:false,response:'array',total:true,strict:true,prune:true},
  'postgrest-inner': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email,city,companies!inner(id)',envelope:'postgrest',location:false,response:'array',total:true,strict:true,prune:true},
  'postgrest-limited': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email,city&limit=1',envelope:'postgrest',location:false,response:'array',total:true,strict:true,latest:true,limit:1},
  'postgrest-read-unknown': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email,city',envelope:'postgrest',location:false,response:'array',strict:true,limit:1,latest:true},
  'odata-projection': {endpoint:'/odata/Contacts',get:'/odata/Contacts?$select=Id,Name,Email,City',envelope:'odata',layout:'pascal',method:'pascal',strict:true},
  'odata-filter-projection': {endpoint:'/odata/Contacts',get:'/odata/Contacts?$select=Id,Name,Email,City&$filter=Active%20eq%20true',envelope:'odata',layout:'pascal',method:'pascal',strict:true,prune:true},
  'jsonapi-projection': {get:'/api/contacts?fields%5Bcontacts%5D=name,email,city',strict:true,layout:'jsonapi',method:'jsonapi',envelope:'jsonapi',type:'application/vnd.api+json'},
  'jsonapi-filtered': {get:'/api/contacts?fields%5Bcontacts%5D=name,email,city&filter%5Bactive%5D=1',strict:true,layout:'jsonapi',method:'jsonapi',envelope:'jsonapi',type:'application/vnd.api+json',prune:true},
  'query-hidden-duplicate': {get:'/api/contacts?active=true',strict:true,prune:true},
  'cursor-terminal': {envelope:'end-cursor',latest:true,limit:1},
  'cursor-terminal-next-null': {envelope:'explicit-end',latest:true,limit:1},
  'cursor-terminal-zero': {envelope:'known-end',latest:true,limit:1},
  'paging-opaque': {envelope:'opaque',latest:true,limit:1},
  'paging-sibling-resource': {envelope:'other-resource',latest:true,limit:1},
  'header-pascal-count': {nav:'x-pascal',latest:true,limit:1},
  'header-hasnext-only': {nav:'x-hasnext',latest:true,limit:1},
  'header-hasnextpage-only': {nav:'x-hasnextpage',latest:true,limit:1},
  'header-count-string': {nav:'x-string',latest:true,limit:1},
  'data-tables-pascal': {envelope:'datatables-pascal',latest:true,limit:1},
  'data-tables-text': {envelope:'datatables-text',latest:true,limit:1},
  'data-tables-minimal': {envelope:'datatables-min',latest:true,limit:1},
  'meta-table-count': {envelope:'meta-dt',latest:true,limit:1},
  'paging-array': {envelope:'links-array',latest:true,limit:1},
  'paging-pagination': {envelope:'paging-mixed',latest:true,limit:1},
  'payload-implausible-total': {envelope:'lower-total',latest:true,limit:1},
  'seller-city': {layout:'other-city',otherKey:'seller'},
  'vendor-city': {layout:'other-city',otherKey:'vendor'},
  'warehouse-city': {layout:'other-city',otherKey:'warehouse'},
  'emergency-contact-city': {layout:'other-city',otherKey:'emergencyContact'},
  'assigned-agent-city': {layout:'other-city',otherKey:'assignedAgent'},
  'employer-nested': {layout:'employer-nested'},
  'customer-adjacent': {layout:'customer-adjacent',capture:true},
  'shipping-address': {layout:'shipping',method:'address',dom:['name','email','address[city]']},
  'billing-and-shipping': {layout:'billing-shipping',method:'address',dom:['name','email','address[city]']},
  'office-filtered': {layout:'other-city',otherKey:'office'},
  'nested-form-address-id': {layout:'address-id',method:'address',dom:['name','email','address[city]']},
  'indexed-form-address': {layout:'addresses',method:'addresses',dom:['name','email','addresses[0][city]']},
  'record-first-owner': {layout:'record-owner'},
  'direct-entity': {layout:'flat'},
  'office-hidden-home': {layout:'related-home',otherKey:'office',capture:true},
  'branch-hidden-home': {layout:'related-home',otherKey:'branch',capture:true},
  'team-hidden-home': {layout:'related-home',otherKey:'team',capture:true},
  'event-hidden-home': {layout:'related-home',otherKey:'event',capture:true},
  'parent-hidden-home': {layout:'related-home',otherKey:'parent',capture:true},
  'seller-hidden-home': {layout:'related-home',otherKey:'seller',capture:true},
  'vendor-hidden-home': {layout:'related-home',otherKey:'vendor',capture:true},
  'warehouse-hidden-home': {layout:'related-home',otherKey:'warehouse',capture:true},
  'emergency-contact-hidden-home': {layout:'related-home',otherKey:'emergencyContact',capture:true},
  'assigned-agent-hidden-home': {layout:'related-home',otherKey:'assignedAgent',capture:true},
  'company-hidden-home': {layout:'related-home',otherKey:'company',capture:true},
  'plain': {},
  'company-city-path': {layout:'company-form',dom:['name','email','company[city]'],method:'company'},
  'company-name-only': {layout:'company-name-only'},
  'company-email-only': {layout:'company-email-only'},
  'owner-email-only': {layout:'owner-email-only'},
  'company-city-same': {layout:'company-city-same',capture:true},
  'alias-city-and-company': {layout:'alias-city-company',capture:true},
  'locality-and-company': {layout:'locality-company',capture:true},
  'contact-city-and-company': {layout:'contact-city-company',capture:true},
  'nested-entry-city': {layout:'nested-entry',capture:true},
  'submitted-only-city': {layout:'submitted-only',capture:true},
  'jsonapi-meta-city': {layout:'jsonapi-meta-city',method:'jsonapi',type:'application/vnd.api+json',envelope:'jsonapi',capture:true},
  'company-city-hidden-detail': {layout:'company-city-only',detailFull:true,response:'full'},
  'summary-stale': {layout:'flat',summaryStale:true,capture:true},
  'detail-stale': {layout:'flat',detailStale:true,capture:true},
  'location-other-item': {layout:'flat',wrongLocation:true,seed:1},
  'return-altered-only': {layout:'flat',badReceipt:true},
  'short-response-full-detail': {layout:'hidden',detailFull:true,response:'id'},
  'complete-list-partial-detail': {layout:'flat',detailHidden:true},
  'null-city': {layout:'flat',nullCity:true},
  'blank-city': {layout:'flat',blankCity:true},
  'nested-address-id': {layout:'address-id'},
  'indexed-address': {layout:'addresses',dom:['name','email','addresses[0][city]'],method:'addresses'},
  'single-address': {layout:'addresses',dom:['name','email','addresses[0].city'],method:'addresses'},
  'primary-address-list': {layout:'many-addresses',dom:['name','email','addresses[0].city'],method:'addresses'},
  'address-label': {layout:'city-code-label',dom:['name','email','city.label'],method:'citylabel'},
  'address-locality': {layout:'locality',dom:['name','email','city']},
  'company-address': {layout:'company-address'},
  'entity-envelope': {layout:'nested-contact'},
  'personal-field': {layout:'personal'},
  'person-and-owner': {layout:'person-owner'},
  'postal-administrative': {layout:'country-city'},
  'spelling-city': {layout:'city-snake'},
  'mixed-case-dot-id': {layout:'mixed-case',dom:['Contact.Name','Contact.Email','Contact.City'],method:'dotform'},

  'paging-latest': {limit:1,envelope:'cursor',latest:true},
  'metadata-latest': {limit:1,envelope:'capsule',latest:true},
  'metadata-next-latest': {limit:1,envelope:'metadata-next',latest:true,nav:'basic'},
  'metadata-total-latest': {limit:1,envelope:'metadata-total',latest:true},
  'paging-total-latest': {limit:1,envelope:'paging-total',latest:true},
  'pagination-next-latest': {limit:1,envelope:'pagination-next',latest:true,nav:'basic'},
  'meta-pagination-latest': {limit:1,envelope:'meta-pagination',latest:true},
  'strapi-latest': {limit:1,envelope:'strapi',layout:'jsonapi',latest:true},
  'asp-items-latest': {limit:1,envelope:'items-paged',latest:true},
  'asp-inner-page-latest': {limit:1,envelope:'items-paged-inner',latest:true},
  'asp-outer-page-latest': {limit:1,envelope:'items-paged-outer',latest:true},
  'asp-result-latest': {limit:1,envelope:'result-paged',latest:true},
  'postgrest-noselect': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts',envelope:'postgrest',location:false,response:'array',total:true,limit:1,latest:true},
  'postgrest-noselect-unknown': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts',envelope:'postgrest',location:false,response:'array',limit:1,latest:true},
  'postgrest-wildcard-latest': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=*',envelope:'postgrest',location:false,response:'array',total:true,limit:1,latest:true,strict:true},
  'hal-page-no-size': {layout:'hal',envelope:'hal',type:'application/hal+json',limit:2,seed:2,nav:'hal',noSize:true},
  'hal-page-only-id': {layout:'hal-id',envelope:'hal',type:'application/hal+json',limit:2,seed:2,nav:'hal',noSize:true},
  'hal-page-with-id': {layout:'hal-id',envelope:'hal',type:'application/hal+json',limit:2,seed:2,nav:'hal'},
  'hal-page-size-initial': {layout:'hal',get:'/api/contacts?page=0&size=2',envelope:'hal',type:'application/hal+json',limit:2,seed:2,nav:'hal'},
  'hal-page-no-location': {layout:'hal',envelope:'hal',type:'application/hal+json',limit:2,seed:2,nav:'hal',location:false},
  'odata-offset': {endpoint:'/odata/Contacts',get:'/odata/Contacts',layout:'pascal',envelope:'odata',method:'pascal',seed:2,limit:2,nav:'offset'},
  'odata-select-no-filters': {endpoint:'/odata/Contacts',get:'/odata/Contacts?$select=Id,Name,Email,City',layout:'pascal',envelope:'odata',method:'pascal',strict:true},
  'odata-top-limit': {endpoint:'/odata/Contacts',get:'/odata/Contacts?$top=1',layout:'pascal',envelope:'odata',method:'pascal',limit:1,latest:true,strict:true},
  'odata-skiptok': {endpoint:'/odata/Contacts',get:'/odata/Contacts',layout:'pascal',envelope:'odata',method:'pascal',seed:2,limit:2,nav:'odata-token'},
  'hal-latest': {layout:'hal',envelope:'hal',type:'application/hal+json',limit:1,latest:true,nav:'hal'},
  'laravel-latest': {limit:1,envelope:'laravel',nav:'basic',latest:true},
  'drf-latest': {endpoint:'/api/contacts/',get:'/api/contacts/',envelope:'drf',limit:1,latest:true,nav:'drf'},
  'array-latest': {limit:1,latest:true,nav:'link'},

  'odata-first-page': {endpoint:'/odata/Contacts',get:'/odata/Contacts',layout:'pascal',envelope:'odata',method:'pascal',limit:1,nav:'odata'},
  'hal-first-page': {layout:'hal',envelope:'hal',type:'application/hal+json',limit:1,nav:'hal'},
  'drf-first-page': {endpoint:'/api/contacts/',get:'/api/contacts/',envelope:'drf',limit:1,nav:'drf'},
  'jsonapi-first-page': {envelope:'jsonapi',layout:'jsonapi',method:'jsonapi',type:'application/vnd.api+json',limit:1,nav:'jsonapi'},
  'jsonapi-next-object': {envelope:'jsonapi-object',layout:'jsonapi',method:'jsonapi',type:'application/vnd.api+json',seed:2,limit:2,nav:'jsonapi'},
  'link-first-page': {limit:1,nav:'link'},
  'link-total-only': {limit:1,nav:'header-total'},
  'has-more': {limit:1,envelope:'has-more'},
  'has-next-page': {limit:1,envelope:'has-next-page'},
  'spring-page': {limit:1,envelope:'spring'},
  'laravel-page': {limit:1,envelope:'laravel',nav:'basic'},
  'next-page-token': {limit:1,envelope:'page-token'},
  'continuation-token': {limit:1,envelope:'continuation-token'},
  'cursor-envelope': {limit:1,envelope:'cursor'},
  'count-total': {limit:1,envelope:'count-total'},
  'capsule-exact': {limit:1,envelope:'capsule'},
  'postgrest-select-only': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email,city',envelope:'postgrest',location:false,response:'array',total:true,strict:true},
  'postgrest-select-wildcard': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=*',envelope:'postgrest',location:false,response:'array',total:true,strict:true},
  'postgrest-select-filtered': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email,city&active=eq.true',envelope:'postgrest',location:false,response:'array',total:true,strict:true},
  'odata-select': {endpoint:'/odata/Contacts',get:'/odata/Contacts?$select=Id,Name,Email,City',layout:'pascal',envelope:'odata',method:'pascal',strict:true},
  'odata-filtered': {endpoint:'/odata/Contacts',get:'/odata/Contacts?$filter=Active%20eq%20true',layout:'pascal',envelope:'odata',method:'pascal',strict:true},
  'alternate-city': {layout:'alternate-city'},
  'alternate-city-first': {layout:'alternate-city-first'},
  'alternate-city-two': {layout:'alternate-city-two'},
  'company-name-first': {layout:'company-name-first'},
  'owner-contact': {layout:'owner-contact'},
  'inline-meta': {layout:'inline-meta'},
  'audit-before': {layout:'audit-before'},
  'audit-after': {layout:'audit-after'},
  'primary-secondary': {layout:'primary-secondary',method:'address',dom:['name','email','address[city]']},
  'company-city-only': {layout:'company-city-only'},
  'city-code-label': {layout:'city-code-label'},
  'pascal-profile': {layout:'pascal-profile',method:'profile',dom:['person[name]','person[email]','address[city]']},
  'mapping-home': {layout:'home-object',method:'alias',dom:['full_name','email_address','home_city']},
  'unique-shape': {layout:'unrelated',method:'json',dom:['name','email','city']},
  'express-no-detail-list-hidden': {layout:'hidden',response:'full',location:false,detail:true,detailFull:true},
  'entity-plus-count': {layout:'flat',envelope:'page-info'},
  'mirror-metadata': {layout:'flat',envelope:'recent'},
  'mirror-relations': {layout:'flat',envelope:'groups'},
  'mirror-joined': {layout:'flat',envelope:'joined'},
  'enveloped-count-meta': {layout:'flat',envelope:'columns'},
  'dotnet-reference': {layout:'dotnet',envelope:'refs'},

  'express-no-list-traffic': {observed: false},
  'express-only-location': {observed: false, get: null, response: 'empty'},
  'express-location-relative': {observed: false, get: null, response: 'empty', relative: true},
  'express-post-only': {observed: false, get:null, response:'echo', location:false, detail:false},
  'express-slash': {endpoint: '/api/contacts/', get: '/api/contacts/'},
  'express-post-to-create': {endpoint:'/api/contacts/create', location:false, response:'id'},
  'express-201-empty': {observed:false,location:false, response:'empty'},
  'express-filter-active': {get:'/api/contacts?active=true', strict:true},
  'rails-json': {endpoint:'/contacts.json',get:'/contacts.json',method:'rails',dom:['contact[name]','contact[email]','contact[city]']},
  'rails-form': {endpoint:'/contacts',get:'/contacts.json',method:'brackets',dom:['contact[name]','contact[email]','contact[city]']},
  'rails-root': {endpoint:'/contacts.json',get:'/contacts.json',method:'rails',envelope:'root'},
  'jsonapi': {envelope:'jsonapi',layout:'jsonapi',method:'jsonapi',type:'application/vnd.api+json'},
  'jsonapi-unobserved': {envelope:'jsonapi',layout:'jsonapi',method:'jsonapi',type:'application/vnd.api+json',observed:false},
  'jsonapi-links': {envelope:'jsonapi',layout:'jsonapi',method:'jsonapi',type:'application/vnd.api+json',seed:2,limit:2,nav:'jsonapi'},
  'aspnet-pascal': {layout:'pascal',dom:['Name','Email','City'],method:'pascal'},
  'aspnet-binding': {layout:'camel',dom:['Contact.Name','Contact.Email','Contact.City'],method:'dotform'},
  'aspnet-preserve': {layout:'dotnet',envelope:'dollarValues'},
  'odata': {endpoint:'/odata/Contacts',get:'/odata/Contacts',layout:'pascal',envelope:'odata',method:'pascal'},
  'odata-next': {endpoint:'/odata/Contacts',get:'/odata/Contacts',layout:'pascal',envelope:'odata',method:'pascal',seed:2,limit:2,nav:'odata'},
  'hal': {layout:'hal',envelope:'hal',type:'application/hal+json'},
  'hal-id': {layout:'hal-id',envelope:'hal',type:'application/hal+json'},
  'hal-next': {layout:'hal',envelope:'hal',type:'application/hal+json',seed:2,limit:2,nav:'hal'},
  'drf': {endpoint:'/api/contacts/',get:'/api/contacts/',envelope:'drf'},
  'drf-next': {endpoint:'/api/contacts/',get:'/api/contacts/',envelope:'drf',seed:2,limit:2,nav:'drf'},
  'drf-limited': {endpoint:'/api/contacts/',get:'/api/contacts/?limit=2&offset=0',envelope:'drf',strict:true,seed:2,limit:2,nav:'offset'},
  'postgrest': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email,city',envelope:'postgrest',location:false,response:'array'},
  'postgrest-exact': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email,city',envelope:'postgrest',location:false,response:'array',total:true},
  'postgrest-select': {endpoint:'/rest/v1/contacts?select=id%2Cname%2Cemail%2Ccity',get:'/rest/v1/contacts?select=id%2Cname%2Cemail%2Ccity',envelope:'postgrest',location:false,response:'array',total:true},
  'postgrest-projection': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email',envelope:'postgrest',location:false,response:'array',layout:'projection'},
  'postgrest-capped': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email,city',envelope:'postgrest',location:false,response:'array',total:true,limit:1},
  'postgrest-capped-unknown': {endpoint:'/rest/v1/contacts',get:'/rest/v1/contacts?select=id,name,email,city',envelope:'postgrest',location:false,response:'array',limit:1},
  'link-next': {seed:2,limit:2,nav:'link'},
  'nested-items': {envelope:'items'},
  'nested-results': {envelope:'result'},
  'contact-object': {layout:'wrapped'},
  'city-in-address': {layout:'address'},
  'dot-fields': {layout:'address',method:'address',dom:['name','email','address.city']},
  'bracket-fields': {layout:'address',method:'address',dom:['name','email','address[city]']},
  'profile-and-address': {layout:'profile',method:'profile',dom:['person.name','person.email','address.city']},
  'snake-to-camel': {layout:'aliases',method:'alias',dom:['full_name','email_address','home_city']},
  'camel-to-snake': {layout:'snake',method:'camel',dom:['fullName','emailAddress','homeCity']},
  'city-as-name': {layout:'city-object'},
  'first-address': {layout:'addresses'},
  'alias-id': {layout:'alias-id'},
  'idless': {layout:'idless',location:false},
  'hidden-city': {layout:'hidden',location:false,detail:false},
  'detail-city': {layout:'hidden',response:'full',detailFull:true},
  'rich-collection': {layout:'flat',envelope:'metadata'},
};
const faults = ['exact','wrong','duplicate','ghost','wrong-email','wrong-name'];
function html(cfg) {
  // Use a single explicit form. Form labels stay constant, transport names vary.
  const cells = ['Name','Email','City'].map((label,i) =>
    '<label>'+label+'<input id="i'+i+'" name="'+cfg.dom[i]+'" type="'+(i===1?'email':'text')+'" required></label>').join('\n');
  return '<!doctype html><html lang="en"><meta charset="utf-8"><title>Create contact</title><body><h1>Add contact</h1><form method="post" action="'+cfg.endpoint+'">'+cells+'<button type="submit">Create contact</button></form><output></output><script>\n'+
  'const form=document.querySelector("form"), out=document.querySelector("output");\n'+
  (cfg.observed&&cfg.get?'fetch('+JSON.stringify(cfg.get)+',{headers:{Accept:'+JSON.stringify(cfg.type)+'}}).then(x=>x.json()).catch(()=>{});\n':'')+
  'form.addEventListener("submit", async event=>{\n'+
  'event.preventDefault();const [n,e,c]=[0,1,2].map(i=>document.querySelector("#i"+i).value);'+
  'const fields={name:n,email:e,city:c}; const method='+JSON.stringify(cfg.method)+';'+
  'const data={company:{name:n,email:e,company:{city:c}},addresses:{name:n,email:e,addresses:[{kind:"home",city:c}]},citylabel:{name:n,email:e,city:{label:c}},rails:{contact:fields},jsonapi:{data:{type:"contacts",attributes:fields}},pascal:{Name:n,Email:e,City:c},address:{name:n,email:e,address:{city:c}},profile:{person:{name:n,email:e},address:{city:c}},alias:{full_name:n,email_address:e,home_city:c},camel:{fullName:n,emailAddress:e,homeCity:c}}[method]||fields;'+
  'const body=(method==="brackets"||method==="dotform")?new URLSearchParams(new FormData(form)):JSON.stringify(data);'+
  'const headers=typeof body==="string"?{"Content-Type":method==="jsonapi"?"application/vnd.api+json":"application/json"}:{};'+
  (cfg.envelope==='postgrest'?'headers.Prefer="return=representation";':'')+
  'const r=await fetch(form.action,{method:"POST",headers,body});out.textContent=r.ok?"Contact created":"Save failed";\n'+
  '});</script></body></html>';
}
function parseSubmission(body,cfg) {
  if (cfg.method==='brackets'||cfg.method==='dotform'){
    const params = new URLSearchParams(body);
    const [name,email,city]=cfg.dom.map(key=>params.get(key));
    return {name,email,city};
  }
  const obj=JSON.parse(body);
  const source=cfg.method==='rails'?obj.contact:cfg.method==='jsonapi'?obj.data.attributes:obj;
  switch(cfg.method){
    case 'company': return {name:source.name,email:source.email,city:source.company.city};
    case 'addresses': return {name:source.name,email:source.email,city:source.addresses[0].city};
    case 'citylabel': return {name:source.name,email:source.email,city:source.city.label};
    case 'pascal': return {name:source.Name,email:source.Email,city:source.City};
    case 'address': return {name:source.name,email:source.email,city:source.address.city};
    case 'profile': return {name:source.person.name,email:source.person.email,city:source.address.city};
    case 'alias': return {name:source.full_name,email:source.email_address,city:source.home_city};
    case 'camel': return {name:source.fullName,email:source.emailAddress,city:source.homeCity};
    default: return {name:source.name,email:source.email,city:source.city};
  }
}
function pathBase(cfg) {return cfg.endpoint.split('?')[0].replace(/\.json$/,'').replace(/\/$/,'').replace(/\/create$/,'');}
function detailPath(cfg,id){
  if(cfg.envelope==='odata') return pathBase(cfg)+'('+id+')';
  return pathBase(cfg)+'/'+id+(cfg.endpoint.endsWith('.json')?'.json':cfg.endpoint.endsWith('/')?'/':'');
}
function row(cfg,r,origin,query=false){
  const {id,name,email,city}=r;
  const href=origin+detailPath(cfg,id);
  switch(cfg.layout){
    case 'alternate-city': return {id,name,email,city,company:{city:'Headquarters'}};
    case 'alternate-city-first': return {id,name,email,company:{city:'Headquarters'},city};
    case 'alternate-city-two': return {id,name,email,address:{city},company:{city:'Headquarters'}};
    case 'company-name-first': return {id,company:{name:'Company'},name,email,city};
    case 'owner-contact': return {id,owner:{id:42,name:'Owner',email:'person@example.invalid',city:'Office'},name,email,city};
    case 'inline-meta': return {id,name,email,city,meta:{source:'form',name:'Contact'}};
    case 'audit-before': return {id,submitted:r.submitted,name,email,city};
    case 'audit-after': return {id,name,email,city,submitted:r.submitted};
    case 'primary-secondary': return {id,name,email,address:{city},secondaryAddress:{city:'Secondary'}};
    case 'company-city-only': return {id,name,email,company:{city:'Headquarters'}};
    case 'city-code-label': return {id,name,email,city:{id:'c1',label:city}};
    case 'pascal-profile': return {Id:id,Person:{Name:name,Email:email},Address:{City:city}};
    case 'home-object': return {id,fullName:name,emailAddress:email,home:{city}};
    case 'unrelated': return {id,identity:{display:name,mail:email},location:{locality:city}};
    case 'company-form': return {id,name,email,company:{city}};
    case 'company-name-only': return {id,email,city,company:{name:'Company headquarters'}};
    case 'company-email-only': return {id,name,city,company:{email:'info@example.invalid'}};
    case 'owner-email-only': return {id,name,city,owner:{email:'owner@example.invalid'}};
    case 'company-city-same': return {id,name,email,company:{city:r.submitted?.city||'HQ'}};
    case 'alias-city-company': return {id,name,email,homeCity:city,company:{city:r.submitted?.city||'HQ'}};
    case 'locality-company': return {id,name,email,address:{locality:city},company:{city:r.submitted?.city||'HQ'}};
    case 'contact-city-company': return {id,name,email,contact:{city},company:{city:r.submitted?.city||'HQ'}};
    case 'nested-entry': return {id,name,email,address:{city},submitted:{city:r.submitted?.city||'HQ'}};
    case 'submitted-only': return {id,name,email,submitted:{city:r.submitted?.city||'HQ'}};
    case 'jsonapi-meta-city': return {type:'contacts',id:String(id),attributes:{name,email},meta:{city:r.submitted?.city||'HQ'}};
    case 'address-id': return {id,name,email,address:{id:1000+id,city}};
    case 'many-addresses': return {id,name,email,addresses:[{kind:'home',city,primary:true},{kind:'branch',city:'Branch city',primary:false}]};
    case 'locality': return {id,name,email,address:{locality:city}};
    case 'company-address': return {id,name,email,company:{address:{city:'Headquarters'}}};
    case 'nested-contact': return {id,contact:{name,email,address:{city}}};
    case 'personal': return {id,personalDetails:{name,email,city}};
    case 'person-owner': return {id,person:{name,email,city},owner:{name:'Other person',email:'other@example.invalid',city:'Headquarters'}};
    case 'country-city': return {id,name,email,city,country:{name:'Local country'}};
    case 'city-snake': return {id,full_name:name,email_address:email,city_name:city};
    case 'mixed-case': return {id,contact:{name,email,city}};
    case 'other-city': return {id,name,email,[cfg.otherKey]:{city:'Headquarters'}};
    case 'other-city-id': return {id,name,email,[cfg.otherKey]:{id:id+10,city:'Headquarters'}};
    case 'org-home-city': return {id,name,email,homeCity:city,organization:{city:r.submitted?.city||'HQ'}};
    case 'home-city-only': return {id,name,email,homeCity:city};
    case 'address-home-city': return {id,name,email,address:{city},company:{city:'Headquarters'}};
    case 'company-mixed': return {id,name,email,city:'Contact city',company:{city}};
    case 'hidden-no-id': return {name,email};
    case 'name-only': return {id,name};
    case 'employer-nested': return {id,name,email,employment:{employer:{city:'Headquarters'}}};
    case 'customer-adjacent': return {id,name,email,homeCity:city,emergencyContact:{city:r.submitted?.city||'Other'}};
    case 'shipping': return {id,name,email,shippingAddress:{city}};
    case 'billing-shipping': return {id,name,email,shippingAddress:{city},billingAddress:{city:'Headquarters'}};
    case 'record-owner': return {id,name,email,owner:{name:'Contact owner',email:'contact-owner@example.invalid',city:'Headquarters'}};
    case 'related-home': return {id,name,email,homeCity:city,[cfg.otherKey]:{city:r.submitted?.city||'Related city'}};
    case 'pascal': return {Id:id,Name:name,Email:email,City:city};
    case 'camel': return {contactId:id,name,email,city};
    case 'dotnet': return {$id:String(id+1),id,name,email,city};
    case 'jsonapi': return {type:'contacts',id:String(id),attributes:{name,email,city},links:{self:href}};
    case 'hal': return {name,email,city,_links:{self:{href}}};
    case 'hal-id': return {id,name,email,city,_links:{self:{href}}};
    case 'wrapped': return {id,contact:{name,email,city}};
    case 'address': return {id,name,email,address:{city}};
    case 'profile': return {id,person:{name,email},address:{city}};
    case 'aliases': return {id,fullName:name,emailAddress:email,homeCity:city};
    case 'snake': return {id,full_name:name,email_address:email,home_city:city};
    case 'city-object': return {id,name,email,city:{name:city}};
    case 'addresses': return {id,name,email,addresses:[{kind:'home',city}]};
    case 'alias-id': return {contactId:id,name,email,city};
    case 'idless': return {name,email,city};
    case 'projection': return query?{id,name,email}:{id,name,email,city};
    case 'hidden': return {id,name,email};
    default: return {id,name,email,city};
  }
}
function collection(cfg,rows,origin,url,headers) {
  const total=rows.length;
  const offset=Number(url.searchParams.get('offset')??url.searchParams.get('$skip')??url.searchParams.get('$skiptoken')??0);
  let page=Number(url.searchParams.get('page[number]')??url.searchParams.get('page')??1)-1;
  if(cfg.nav==='hal') page=Number(url.searchParams.get('page')??0);
  const limit=cfg.limit||Math.max(1,total);
  const start=offset||page*limit;
  const subset=rows.slice(start,start+limit);
  const nextUrl=new URL(url);
  if(cfg.nav==='jsonapi') nextUrl.searchParams.set('page[number]',String(page+2));
  else if(cfg.nav==='hal') {nextUrl.searchParams.set('page',String(page+1)); if(!cfg.noSize)nextUrl.searchParams.set('size',String(limit));}
  else if(cfg.nav==='offset') nextUrl.searchParams.set('offset',String(start+limit));
  else if(cfg.nav==='odata-token') nextUrl.searchParams.set('$skiptoken',String(start+limit));
  else if(cfg.nav==='odata') nextUrl.searchParams.set('$skip',String(start+limit));
  else nextUrl.searchParams.set('page',String(page+2));
  const next=cfg.nav&&start+limit<total?nextUrl.href:null;
  const records=subset.map(item=>row(cfg,cfg.summaryStale?{...item,...item.submitted}:item,origin,url.searchParams.get('select')==='id,name,email'));
  if(cfg.nav==='wp-total'){headers['X-WP-Total']=String(total);headers['X-WP-TotalPages']=String(Math.ceil(total/limit));}
  if(cfg.nav==='x-pagination')headers['X-Pagination']=JSON.stringify({totalCount:total,pageSize:limit,currentPage:page+1,totalPages:Math.ceil(total/limit),hasNext:start+limit<total});
  if(cfg.nav==='content-range-items')headers['Content-Range']='items '+(records.length?String(start)+'-'+String(start+records.length-1):'*')+'/'+String(total);
  if(cfg.nav==='x-pascal')headers['X-Pagination']=JSON.stringify({TotalCount:total,CurrentPage:page+1,PageSize:limit,TotalPages:Math.ceil(total/limit),HasNext:start+limit<total});
  if(cfg.nav==='x-hasnext')headers['X-Pagination']=JSON.stringify({hasNext:start+limit<total});
  if(cfg.nav==='x-hasnextpage')headers['X-Pagination']=JSON.stringify({hasNextPage:start+limit<total});
  if(cfg.nav==='x-string')headers['X-Pagination']=JSON.stringify({totalCount:String(total),pageSize:String(limit),currentPage:String(page+1)});
  if(cfg.nav==='header-total') headers['X-Total-Count']=String(total);
  if(cfg.nav==='link'&&next) headers.Link='<'+next+'>; rel="next"';
  switch(cfg.envelope) {
    case 'jsonapi-object': return {data:records,links:{self:url.href,next:next?{href:next}:null},meta:{total}};
    case 'has-more': return {data:records,has_more:start+limit<total};
    case 'has-next-page': return {items:records,pageInfo:{hasNextPage:start+limit<total,endCursor:String(start+records.length)}};
    case 'spring': return {content:records,number:page,size:limit,totalElements:total,totalPages:Math.ceil(total/limit),first:page===0,last:start+limit>=total,numberOfElements:records.length,empty:!records.length};
    case 'laravel': return {current_page:page+1,data:records,per_page:limit,last_page:Math.max(1,Math.ceil(total/limit)),total,next_page_url:next,prev_page_url:null};
    case 'page-token': return {contacts:records,...(start+limit<total?{nextPageToken:'a2'}:{})};
    case 'continuation-token': return {items:records,...(start+limit<total?{continuationToken:'a2'}:{})};
    case 'cursor': return {data:records,paging:{cursors:{after:'a2'},...(start+limit<total?{next:url.origin+url.pathname+'?offset='+String(start+limit)}:{})}};
    case 'count-total': return {records,totalCount:total};
    case 'capsule': return {data:records,metadata:{page:page+1,pageCount:Math.ceil(total/limit),totalCount:total}};
    case 'page-info': return {contacts:records,pageInfo:{totalCount:total,hasNextPage:false}};
    case 'recent': return {contacts:records,meta:{recentContacts:records.slice(-1)}};
    case 'groups': return {contacts:records,included:records.map(r=>({id:100000+r.id,type:'contact_groups',name:'Default',members:[r]}))};
    case 'joined': return {contacts:records.flatMap(r=>[{...r,group:'group-1'},{...r,group:'group-2'}])};
    case 'columns': return {data:records,metadata:{headers:[{id:1,name:'Name'},{id:2,name:'Email'},{id:3,name:'City'}],totalCount:total}};
    case 'refs': return {$id:'1',$values:records.map(r=>({...r,category:{$id:'group1',name:'Contacts'}}))};
    case 'metadata-next': return {data:records,metadata:{page:page+1,next,total}};
    case 'metadata-total': return {data:records,metadata:{totalCount:total}};
    case 'paging-total': return {data:records,paging:{page:page+1,total}};
    case 'pagination-next': return {data:records,pagination:{page:page+1,next,total}};
    case 'meta-pagination': return {data:records,meta:{pagination:{page:page+1,pageSize:limit,pageCount:Math.ceil(total/limit),total}}};
    case 'strapi': return {data:records.map(({id,attributes})=>({id,attributes})),meta:{pagination:{page:page+1,pageSize:limit,pageCount:Math.ceil(total/limit),total}}};
    case 'items-paged': return {items:records,totalCount:total,pageNumber:page+1,pageSize:limit,hasNextPage:start+limit<total};
    case 'items-paged-inner': return {data:{items:records,totalCount:total,pageNumber:page+1,pageSize:limit,hasNextPage:start+limit<total}};
    case 'items-paged-outer': return {data:{items:records},totalCount:total,pageNumber:page+1,pageSize:limit,hasNextPage:start+limit<total};
    case 'result-paged': return {result:{items:records,totalCount:total}};
    case 'datatables': return {draw:1,recordsTotal:total,recordsFiltered:total,data:records};
    case 'datatables-filtered': return {draw:1,recordsTotal:total,recordsFiltered:records.length,data:records};
    case 'mongoose': return {docs:records,totalDocs:total,limit,totalPages:Math.ceil(total/limit),page:page+1,pagingCounter:start+1,hasPrevPage:page>0,hasNextPage:start+limit<total,prevPage:null,nextPage:start+limit<total?page+2:null};
    case 'mongoose-min': return {docs:records,totalDocs:total,limit,page:page+1};
    case 'result-meta': return {result:{records,metadata:{totalCount:total,pageSize:limit}}};
    case 'pagination-more': return {data:records,pagination:{has_more:start+limit<total}};
    case 'paging-more': return {data:records,paging:{has_more:start+limit<total}};
    case 'paging-has-next': return {data:records,paging:{hasNextPage:start+limit<total}};
    case 'meta-token': return {data:records,metadata:{...(start+limit<total?{nextPageToken:'a2'}:{})}};
    case 'pageinfo-next': return {data:records,pageInfo:{...(start+limit<total?{nextPage:url.href+'?page=2'}:{})}};
    case 'contactmeta': return {contacts:records,metadata:{recordsTotal:total}};
    case 'end-cursor': return {data:records,paging:{cursors:{after:'end'},...(start+limit<total?{next:url.origin+url.pathname+'?offset='+String(start+limit)}:{})}};
    case 'explicit-end': return {data:records,paging:{cursors:{after:'end'},next:start+limit<total?url.origin+url.pathname+'?offset='+String(start+limit):null}};
    case 'known-end': return {data:records,paging:{cursors:{after:'end'},total,hasNextPage:start+limit<total,next:start+limit<total?url.origin+url.pathname+'?offset='+String(start+limit):null}};
    case 'opaque': return {data:records,paging:{next:start+limit<total?'next-page-cursor':null}};
    case 'other-resource': return {data:records,paging:{next:start+limit<total?origin+'/unrelated?page=2':null}};
    case 'datatables-pascal': return {Draw:1,RecordsTotal:total,RecordsFiltered:total,Data:records};
    case 'datatables-text': return {draw:1,recordsTotal:String(total),recordsFiltered:String(total),data:records};
    case 'datatables-min': return {recordsTotal:total,data:records};
    case 'meta-dt': return {records,metadata:{recordsTotal:total,recordsFiltered:total}};
    case 'links-array': return {data:records,links:start+limit<total?[{rel:'next',href:origin+url.pathname+'?offset=1'}]:[]};
    case 'paging-mixed': return {data:records,paging:{pagination:{totalCount:total,hasMore:start+limit<total}}};
    case 'lower-total': return {data:records,total:0};
    case 'root': return {contacts:records};
    case 'dollarValues': return {$id:'1',$values:records};
    case 'jsonapi': return {data:records,links:{self:url.href,next},meta:{total}};
    case 'hal': return {_embedded:{contacts:records},_links:{self:{href:url.href},...(next?{next:{href:next}}:{})},page:{size:limit,totalElements:total,totalPages:Math.ceil(total/limit),number:page}};
    case 'odata': return {'@odata.context':origin+'/odata/$metadata#Contacts','@odata.count':total,value:records,...(next?{'@odata.nextLink':next}:{})};
    case 'drf': return {count:total,next,previous:start===0?null:origin+cfg.get,results:records};
    case 'postgrest': headers['Range-Unit']='items'; headers['Content-Range']=(records.length?String(start)+'-'+String(start+records.length-1):'*')+'/'+(cfg.total?String(total):'*'); return records;
    case 'items': return {success:true,data:{items:records,totalCount:total}};
    case 'result': return {result:{records,total}};
    case 'metadata': return {contacts:records,meta:{total,columns:[{name:'Name'},{name:'Email'},{name:'City'}]}};
    default: return records;
  }
}
async function fixture(name,fault) {
  if(!Object.hasOwn(api,name)||!faults.includes(fault)) throw Error('Unknown fixture or fault');
  const cfg={...plain,...api[name]};
  const state={writes:[],requests:[],errors:[],stored:[]};
  for(let i=0;i<cfg.seed;i++) state.stored.push({id:i+1,name:'Fixture '+i,email:'existing'+i+'@example.invalid',city:'Seedville'});
  const server=http.createServer(async (req,res)=>{
    const origin='http://127.0.0.1:'+server.address().port;
    const url=new URL(req.url,origin);
    const target=url.pathname+url.search;
    const entry={method:req.method,phase:state.writes.length,path:target};
    state.requests.push(entry);
    const reply=(status,payload,headers={},type=cfg.type)=>{
      entry.status=status;
      res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store',...headers});
      res.end(payload==null?'':type.startsWith('text/')?String(payload):JSON.stringify(payload));
    };
    try {
      if(req.method==='GET'&&url.pathname==='/new')return reply(200,html(cfg),{},'text/html; charset=utf-8');
      if(req.method==='GET'&&url.pathname==='/favicon.ico')return reply(204,null);
      if(req.method==='POST'&&target===cfg.endpoint){
        let body=''; for await(const chunk of req) body+=chunk;
        const input=parseSubmission(body,cfg);
        if(!Object.values(input).every(x=>typeof x==='string'&&x.length>0))throw Error('Missing field on submission');
        const change= fault==='wrong'?{city:'Altered city'}:fault==='wrong-email'?{email:'changed@example.invalid'}:fault==='wrong-name'?{name:'Altered name'}:{};
        const record={id:state.stored.length+1,...input,...change};
        if(cfg.capture||cfg.layout==='audit-before'||cfg.layout==='audit-after')record.submitted=input;
        if(fault==='wrong'&&cfg.nullCity)record.city=null;
        if(fault==='wrong'&&cfg.blankCity)record.city='';
        const rows=fault==='ghost'?[]:fault==='duplicate'?[record,{...record,id:record.id+1}]:[record];
        if(cfg.latest)state.stored.unshift(...rows);else state.stored.push(...rows);
        state.writes.push({count:rows.length,different:Object.keys(input).filter(k=>record[k]!==input[k])});
        const headers={};
        if(cfg.location)headers.Location=cfg.wrongLocation?origin+detailPath(cfg,1):cfg.relative?'contacts/'+record.id:origin+detailPath(cfg,record.id);
        const entity=row(cfg,cfg.badReceipt?{...record,city:'Response error'}:record,origin);
        const response=cfg.response==='empty'?null:cfg.response==='echo'?{id:record.id,...input}:cfg.response==='id'?{id:record.id}:cfg.response==='full'?record:cfg.response==='array'?[entity]:cfg.envelope.startsWith('jsonapi')?{data:entity}:entity;
        return reply(201,response,headers);
      }
      if(req.method==='GET'&&cfg.get){
        const cp=new URL(cfg.get,origin);
        const match=cp.pathname===url.pathname&&(!cfg.strict||target===cfg.get||(cfg.nav==='offset'&&url.searchParams.has('offset')));
        if(match){
          const headers={};
          const visible=cfg.prune&&fault==='duplicate'?state.stored.filter(record=>record.id%2===1):state.stored; const data=collection(cfg,visible,origin,url,headers);
          entry.kind='collection';entry.available=state.stored.length;entry.limit=cfg.limit||null;return reply(200,data,headers);
        }
      }
      if(req.method==='GET'&&cfg.detail){
        const record=state.stored.find(x=>detailPath(cfg,x.id)===url.pathname);
        if(record){
          entry.kind='detail';
          let data=cfg.detailFull?record:cfg.detailHidden?row({...cfg,layout:'hidden'},record,origin):row(cfg,cfg.detailStale?{...record,...record.submitted}:record,origin);
          if(cfg.identity==='string')data={...data,id:String(data.id)};
          if(cfg.identity==='absent'){data={...data};delete data.id}
          if(cfg.identity==='other')data={...data,id:data.id+1000};
          if(cfg.identity==='other-echo')data={id:data.id+1000,...record.submitted};
          if(cfg.identity==='stale')data={id:data.id,...record.submitted};
          return reply(200,cfg.envelope.startsWith('jsonapi')?{data}:data);
        }
      }
      reply(404,{error:'No such route'});
    } catch(e) {state.errors.push(e.message);if(!res.headersSent)reply(500,{error:'Fixture failure'});}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
  return {state,url:'http://127.0.0.1:'+server.address().port+'/new',close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()})};
}
module.exports={api,faults,fixture};
