// Local calendar only. No holiday API, location access, or network calls.
var XiaobaobaoThemes={
 pick(preference='auto',date=new Date()){
  if(preference!=='auto')return preference;
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Singapore',month:'numeric',day:'numeric'}).formatToParts(date);const get=k=>Number(parts.find(p=>p.type===k)?.value),m=get('month'),d=get('day');
  if(m===10&&d>=20||m===11&&d===1)return 'halloween';
  if(m===12&&d<=26)return 'christmas';
  if(m===12&&d>=27||m===1&&d<=7)return 'newyear';
  if(m===2&&d<=14)return 'valentine';
  if(m===8&&d<=9)return 'singapore';
  return 'galaxy';
 },
 icons:{galaxy:'✦',halloween:'🎃',christmas:'🎄',newyear:'✨',valentine:'♡',lunar:'🧧',singapore:'🇸🇬',none:''},
 labels:{galaxy:'Ruler of the Baobao Universe',halloween:'Little pumpkin galaxy',christmas:'Cosy Christmas galaxy',newyear:'A new little universe',valentine:'A galaxy full of love',lunar:'Prosperous little paws',singapore:'Little red-dot galaxy',none:'Simple little bear'}
};
