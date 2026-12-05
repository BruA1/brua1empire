// Only generated test tones. No original instrumental storage or binding.
const mp3="/+MYxAAK8AbVuUEAAv9HcNtgBg+D4PvUCAIHIPg+fxOD4PoggcRB8H34IOu/wxwG/SGOXfznT7ulJoc4WcQ3/GVEJRyhC3+D/+MYxA8QmUKQAZRQAG8H6ge5ABlxEnAPiYDmR1gd6mHvgGgCQCorCKC6//IR6KpEPh8ab//5CgNCUJA1/4lOg0r//////////+MYxAcOaKY8Ad4AAP/////40iEYA4ASSQXAKMCsF4wfwajCHFKMQulwxvhNjDbBaMD0D4FAXiEAMDAKoSW07dP//vgSpVAg/+MYxAgNqKYsAFa8YCmJFGfQGycnl9GIANucd+h5p+CpmGqC8YJQC5QA8gRBoACAVL6x////3+U///9a/1//fGMDIYEAAdcF/+MYxAwO6KYsAKewgIIBpyIHmpGIyKqc5FMpq8iHmHkCsYMoFpgYARG6RjOX8Urx///Z/v9P////////Rf//+TsVQOAwSYQN/+MYxAsNaKYwAAb+RJgKECJ0AhGBgSyEkYCKDdEgESDADgwAMAVCAAsiAEECa4b/////+j///1L///4xgBgAA30DACAcDAsB/+MYxBANOKZAAVYAACAQC8DEaMsDH2bUDq7FsDekP4DBsCADAMAkAIF4CQCiPhmBCiEgEj/HMIIwyn+MwVBZggpIuB2k4jeP/+MYxBYSiS6UKZRoAIA5NITgLgBtwDgYSK//gnYK+PMd4mZT//8zL5usvhc//y4nPh8u//6AfAZomNf//QTcauQqO1ct2AA//+MYxAYM8LbRucMAA/2Zl/4zMpcYMzNxmZtVAm/VVAQp/QUGCvBQUKf4KDHf0FChvgoMFP8FChv+SCpMQU1FMy4xMDCqqqqq";
export function syntheticAudio(format){
 if(format==="mp3")return Uint8Array.from(atob(mp3),c=>c.charCodeAt(0));
 if(format!=="wav")throw Error("Invalid format");
 const rate=8000,n=rate,bytes=new Uint8Array(44+n*2),v=new DataView(bytes.buffer);
 const str=(i,s)=>{for(let k=0;k<s.length;k++)bytes[i+k]=s.charCodeAt(k);};
 str(0,"RIFF");v.setUint32(4,bytes.length-8,true);str(8,"WAVE");str(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,"data");v.setUint32(40,n*2,true);
 for(let k=0;k<n;k++)v.setInt16(44+k*2,Math.round(2000*Math.sin(2*Math.PI*440*k/rate)*Math.min(1,k/80,(n-k)/80)),true);
 return bytes;
}
