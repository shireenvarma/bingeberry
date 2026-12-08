export const CALENDAR_COLORS={sage:'Sage',sky:'Sky',amber:'Amber',rose:'Rose',plum:'Plum',slate:'Slate'};
export const calendarColor=value=>Object.hasOwn(CALENDAR_COLORS,value)?value:'';
export const CALENDAR_LAYERS={all:'Holidays & observances',india:'India holidays only',none:'Hide holidays'};

// Source: Government of India IIRS gazetted holiday calendar. Moon-sighting dates are provisional.
const india={
  2026:{'01-26':'Republic Day','03-04':'Holi','03-21':'Id-ul-Fitr*','03-26':'Ram Navami','03-31':'Mahavir Jayanti','04-03':'Good Friday',
    '05-01':'Buddha Purnima','05-27':'Bakrid*','06-26':'Muharram*','08-15':'Independence Day','08-26':'Milad-un-Nabi',
    '09-04':'Janmashtami','10-02':'Gandhi Jayanti','10-20':'Dussehra','11-08':'Diwali','11-24':"Guru Nanak's Birthday",'12-25':'Christmas Day'},
  2027:{'01-26':'Republic Day','03-10':'Id-ul-Fitr*','03-23':'Holi','03-26':'Good Friday','04-15':'Ram Navami','04-19':'Mahavir Jayanti',
    '05-17':'Bakrid*','05-20':'Buddha Purnima','06-16':'Muharram*','08-15':'Independence Day / Milad-un-Nabi*','08-25':'Janmashtami',
    '10-02':'Gandhi Jayanti','10-09':'Dussehra','10-29':'Diwali','11-14':"Guru Nanak's Birthday",'12-25':'Christmas Day'},
};
// Selected UN observances useful for content planning; not public holidays.
const observances={'01-24':'International Day of Education','02-21':'International Mother Language Day',
  '03-08':"International Women's Day",'03-22':'World Water Day','04-07':'World Health Day',
  '04-22':'International Mother Earth Day','05-20':'World Bee Day','06-05':'World Environment Day',
  '06-21':'International Day of Yoga','07-30':'International Day of Friendship','08-12':'International Youth Day',
  '09-08':'International Literacy Day','09-27':'World Tourism Day','10-01':'International Coffee Day',
  '10-16':'World Food Day','11-14':'World Diabetes Day','12-03':'International Day of Persons with Disabilities','12-10':'Human Rights Day'};

export function calendarHolidays(day,layer='all') {
  if(layer==='none')return [];
  const year=day.slice(0,4),date=day.slice(5);
  return [
    {name:india[year]?.[date],label:'India public holiday'},
    {name:layer==='all'?observances[date]:null,label:'International observance'},
  ].filter(item=>item.name);
}
