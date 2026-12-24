const text={type:'string'}
const strings={type:'array',items:text}
const shared={task:text,project:text}
const envelope={...shared,title:text,text}
const chart={
  type:'object',additionalProperties:false,required:['title','unit','range','labels','series'],
  properties:{
    title:text,unit:text,range:text,style:{enum:['line','bar','table']},labels:strings,
    series:{type:'array',items:{type:'object',additionalProperties:false,required:['name','values'],
      properties:{name:text,values:{type:'array',items:{type:['number','null']}}}}}
  }
}
const fields={type:'array',items:{
  type:'object',additionalProperties:false,required:['id','type','label'],
  properties:{id:text,type:{enum:['text','single','multi']},label:text,required:{type:'boolean'},options:strings,
    initial:{oneOf:[text,strings]}}
}}
const graphic={chart,chartId:text}

// Declare only actions supported by this adapter. No general inbox read is advertised.
function define(name,description,properties,required) {
  return {name,description,inputSchema:{type:'object',properties,required,additionalProperties:false}}
}

export const tools=[
  define('send_text','投递无需回复的消息或进度，可附图表。',{...envelope,...graphic,progress:{type:'boolean'}},['title','text']),
  define('send_notification','发送单向通知。是否提醒由用户在设备上设置。',envelope,['title','text']),
  define('send_file','上传投递目录内的相对路径。Codex 默认目录为用户主目录下的 LittleCase/Outbox，可由 LC_EXPORT_ROOT 指定。',{...shared,path:text},['path']),
  define('send_report','投递只读交付报告。paths 仅填写本任务的相对文件路径，分别列出实测和未验证项。',
    {...envelope,...graphic,verified:strings,unverified:strings,paths:strings},['title','text','verified','unverified']),
  define('send_chart','发送一张图表，返回的条目标识可作为 chartId。缺失数据使用 null。',{...envelope,chart},['title','chart']),
  define('request_input','向用户发送交互表单或问答。每个字段提供唯一英文 id、标签与类型。单选和多选使用 options。可附图表。',
    {...envelope,...graphic,fields,type:{enum:['form','question']}},['type','title','text','fields']),
  define('get_response','仅查询本任务原请求的状态，首次取回已提交的答案。',{requestId:text},['requestId']),
  define('cancel_request','撤销本任务已不再需要输入的未提交请求。',{requestId:text},['requestId'])
]
