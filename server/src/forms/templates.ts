/**
 * قوالب النماذج الإلكترونية (مأخوذة من نماذج الدليل الإجرائي لإدارة هندسة وتطوير المنتجات).
 * كل سجل نموذج يحفظ مفتاح القالب وإصداره؛ لا تغيّر قالباً منشوراً، بل أضف إصداراً جديداً منه
 * وأبقِ القديم لعرض السجلات السابقة.
 */

export interface TableColumn {
  key: string
  label: string
  type: 'text' | 'textarea' | 'date' | 'choice'
  options?: string[]
  /** مطلوب في كل صف عند الإرسال. */
  required?: boolean
  /** مطلوب عند الإرسال إذا كانت قيمة عمود آخر في الصف تساوي value (مثل: لا ينطبق ← السبب). */
  requiredWhen?: { column: string; value: string }
}

interface BaseField {
  key: string
  label: string
  hint?: string
}

export interface ValueField extends BaseField {
  type: 'text' | 'textarea' | 'date' | 'choice'
  options?: string[]
  required?: boolean
  /** يُعرض بنصف العرض بجوار الحقل التالي. */
  half?: boolean
}

export interface TableField extends BaseField {
  type: 'table'
  columns: TableColumn[]
  /** صفوف ثابتة (مثل مجالات المراجعة): عنوان كل صف من القالب ولا يُضاف أو يُحذف صف. */
  fixedRows?: string[]
  /** عنوان عمود الصفوف الثابتة. */
  rowHeader?: string
  /** يلزم صف واحد على الأقل عند الإرسال. */
  required?: boolean
  note?: string
}

/** يُعرض من قرار مرحلة التوقيع (القرار والتعليق والتاريخ ومرجع الموافقة)، ولا يُعبّأ يدوياً. */
export interface SignoffField extends BaseField {
  type: 'signoff'
  stage: string
}

/** ملخص محسوب من عمود اختيار في جدول (مثل: إجمالي حالات الاختبار وناجح وغير ناجح). */
export interface TallyField extends BaseField {
  type: 'tally'
  table: string
  column: string
}

export type FormField = ValueField | TableField | SignoffField | TallyField

export interface FormSection {
  key: string
  title: string
  note?: string
  /** تنبيه بارز (مثل: لا تُدرج الأسرار في النموذج). */
  warning?: string
  fields: FormField[]
}

export interface FormStage {
  key: string
  /** وصف الدور كما في النموذج، مثل «مراجعة». */
  label: string
  /** صاحب الدور، مثل «مدير قسم التحليل والتصميم». */
  role: string
  approveLabel: string
  returnLabel: string
  commentLabel: string
}

export interface FormTemplate {
  key: string
  version: number
  /** بادئة الرقم المرجعي. */
  prefix: string
  title: string
  purpose: string
  /** المرجع المرتبط (السياسة أو الإجراء ذو العلاقة). */
  reference: string
  /** الإدارة المالكة للنموذج (تظهر في ترويسة النسخة المطبوعة). */
  owner: string
  /** دور المعدّ (التسلسل 0 في المراجعة والتوثيق). */
  preparer: { label: string; role: string }
  /** مراحل التوقيع بعد الإعداد بالترتيب. */
  stages: FormStage[]
  sections: FormSection[]
}

const RETURN_COMPLETE = 'إعادة للاستكمال'
const RETURN_FIX = 'إعادة للمعالجة'
/** النماذج الأربعة صادرة عن الدليل الإجرائي لإدارة هندسة وتطوير المنتجات. */
const OWNER = 'إدارة هندسة وتطوير المنتجات'

const requirements: FormTemplate = {
  key: 'requirements',
  version: 1,
  prefix: 'REQ',
  title: 'نموذج تحليل المتطلبات الفنية',
  purpose: 'توثيق المتطلبات الفنية للحل ونطاقه ومعايير قبولها القابلة للتحقق، ومتابعة الاستفسارات المفتوحة حتى اعتمادها.',
  reference: 'سياسة تصميم وهندسة المنتجات التقنية وإجراء تطوير وبناء المنتجات التقنية',
  owner: OWNER,
  preparer: { label: 'إعداد', role: 'أخصائي تحليل أعمال / مهندس الحلول بحسب النطاق' },
  stages: [
    {
      key: 'review',
      label: 'مراجعة',
      role: 'مدير قسم التحليل والتصميم والجهات الفنية المعنية',
      approveLabel: 'موافقة',
      returnLabel: RETURN_COMPLETE,
      commentLabel: 'نتيجة المراجعة والملاحظات',
    },
    {
      key: 'approve',
      label: 'اعتماد',
      role: 'صاحب الصلاحية وفق الإجراء المرتبط',
      approveLabel: 'اعتماد',
      returnLabel: RETURN_COMPLETE,
      commentLabel: 'ملاحظات الاعتماد',
    },
  ],
  sections: [
    {
      key: 'solution',
      title: 'المتطلبات والحل',
      fields: [
        { key: 'businessRef', label: 'مرجع متطلبات الأعمال وإصدارها', type: 'text', required: true },
        { key: 'solution', label: 'وصف الحل والنطاق الفني', type: 'textarea', required: true },
        { key: 'assumptions', label: 'الافتراضات والقيود والاعتماديات', type: 'textarea' },
      ],
    },
    {
      key: 'register',
      title: 'سجل المتطلبات الفنية',
      fields: [
        {
          key: 'requirements',
          label: 'سجل المتطلبات الفنية',
          type: 'table',
          required: true,
          note: 'يشمل السجل متطلبات البيانات والصلاحيات والأداء والتوافر والتشغيل بحسب النطاق. تُكتب المتطلبات بمعايير قابلة للتحقق.',
          columns: [
            { key: 'id', label: 'معرّف المتطلب', type: 'text', required: true },
            { key: 'description', label: 'الوصف والنوع', type: 'textarea', required: true },
            { key: 'source', label: 'المصدر والأولوية', type: 'text' },
            { key: 'acceptance', label: 'معيار القبول وطريقة التحقق', type: 'textarea', required: true },
            { key: 'designRef', label: 'مرجع التصميم', type: 'text' },
          ],
        },
      ],
    },
    {
      key: 'questions',
      title: 'الاستفسارات والنقاط المفتوحة',
      fields: [
        {
          key: 'questions',
          label: 'الاستفسارات والنقاط المفتوحة',
          type: 'table',
          columns: [
            { key: 'point', label: 'النقطة', type: 'textarea', required: true },
            { key: 'owner', label: 'المسؤول عن الرد', type: 'text' },
            { key: 'targetDate', label: 'التاريخ المستهدف', type: 'date' },
            { key: 'resolution', label: 'القرار أو المعالجة', type: 'textarea' },
          ],
        },
      ],
    },
    {
      key: 'review',
      title: 'الوثائق ونتيجة المراجعة',
      fields: [
        {
          key: 'documents',
          label: 'الوثائق والمخططات الداعمة',
          type: 'textarea',
          hint: 'اذكر الوثائق وروابطها، ويمكن إرفاق الملفات في قسم المرفقات.',
        },
        { key: 'reviewResult', label: 'نتيجة المراجعة والملاحظات', type: 'signoff', stage: 'review' },
      ],
    },
  ],
}

const design: FormTemplate = {
  key: 'design',
  version: 1,
  prefix: 'DES',
  title: 'نموذج اعتماد التصميم الهندسي',
  purpose: 'مراجعة وثيقة التصميم الهندسي (SDD) في مجالاتها الرئيسية وتوثيق قرار صاحب الصلاحية باعتمادها أو إعادتها للاستكمال.',
  reference: 'سياسة تصميم وهندسة المنتجات التقنية وإجراء تطوير وبناء المنتجات التقنية',
  owner: OWNER,
  preparer: { label: 'إعداد', role: 'مهندس الحلول' },
  stages: [
    {
      key: 'approve',
      label: 'اعتماد',
      role: 'صاحب الصلاحية بالمركز',
      approveLabel: 'اعتماد',
      returnLabel: RETURN_COMPLETE,
      commentLabel: 'المبررات ومرجع القرار',
    },
  ],
  sections: [
    {
      key: 'areas',
      title: 'مجالات مراجعة التصميم',
      fields: [
        {
          key: 'areas',
          label: 'مجالات مراجعة التصميم',
          type: 'table',
          rowHeader: 'مجال المراجعة',
          fixedRows: [
            'وثيقة التصميم SDD ورابطها وإصدارها',
            'ملخص التصميم والتغييرات عن الإصدار السابق',
            'نطاق الاعتماد والمكونات المتأثرة',
            'المتطلبات والتكامل والبيانات',
            'التنفيذ والتشغيل والدعم',
            'الأمن السيبراني',
            'البنية المؤسسية',
          ],
          note: 'اكتب لكل مجال النتيجة والملاحظات، أو سبب عدم الانطباق.',
          columns: [
            { key: 'result', label: 'النتيجة والملاحظات أو سبب عدم الانطباق', type: 'textarea', required: true },
            { key: 'refs', label: 'المراجع والتاريخ', type: 'text' },
          ],
        },
      ],
    },
    {
      key: 'decision',
      title: 'الملاحظات والقرار',
      fields: [
        { key: 'remaining', label: 'الملاحظات المتبقية وكيفية معالجتها', type: 'textarea' },
        { key: 'decision', label: 'قرار صاحب الصلاحية', type: 'signoff', stage: 'approve' },
      ],
    },
  ],
}

const UAT_STATUSES = ['ناجح', 'غير ناجح', 'لم ينفذ']

const uat: FormTemplate = {
  key: 'uat',
  version: 1,
  prefix: 'UAT',
  title: 'نموذج اختبار وقبول المنتج (UAT)',
  purpose: 'توثيق اختبار قبول المستخدم وحالاته ونتائجه والعيوب ومعالجتها، وقرار الإدارة المعنية وتوصية الجودة بشأن جاهزية الإطلاق.',
  reference: 'إجراء اختبار وضمان جودة المنتجات',
  owner: OWNER,
  preparer: { label: 'تنسيق وتوثيق الاختبار', role: 'مهندس الجودة' },
  stages: [
    {
      key: 'accept',
      label: 'تقييم المخرجات والموافقة عليها',
      role: 'الإدارة المعنية',
      approveLabel: 'قبول',
      returnLabel: RETURN_FIX,
      commentLabel: 'المبررات والملاحظات المتبقية وقرارها',
    },
  ],
  sections: [
    {
      key: 'plan',
      title: 'نطاق الاختبار',
      fields: [
        { key: 'release', label: 'الإصدار والبيئة وفترة الاختبار', type: 'text', required: true },
        { key: 'scope', label: 'نطاق اختبار قبول المستخدم', type: 'textarea', required: true },
        { key: 'criteria', label: 'المتطلبات ومعايير القبول المرجعية', type: 'textarea', required: true },
        { key: 'participants', label: 'المشاركون وجاهزية البيانات والبيئة', type: 'textarea' },
      ],
    },
    {
      key: 'cases',
      title: 'حالات الاختبار ونتائجها',
      fields: [
        {
          key: 'cases',
          label: 'حالات الاختبار ونتائجها',
          type: 'table',
          required: true,
          note: 'حالة الاختبار: ناجح / غير ناجح / لم ينفذ. تُرفق التفاصيل والأدلة عند الحاجة، وتوثق إعادة الاختبار بعد المعالجة.',
          columns: [
            { key: 'caseRef', label: 'الحالة ومرجع المتطلب', type: 'text', required: true },
            { key: 'steps', label: 'الخطوات والنتيجة المتوقعة', type: 'textarea', required: true },
            { key: 'actual', label: 'النتيجة الفعلية والدليل', type: 'textarea' },
            { key: 'status', label: 'الحالة', type: 'choice', options: UAT_STATUSES, required: true },
            { key: 'defectRef', label: 'مرجع العيب', type: 'text' },
          ],
        },
      ],
    },
    {
      key: 'defects',
      title: 'العيوب وقرار قبول المستخدم',
      fields: [
        {
          key: 'defects',
          label: 'العيوب',
          type: 'table',
          columns: [
            { key: 'defect', label: 'مرجع العيب ووصفه', type: 'textarea', required: true },
            { key: 'severity', label: 'الشدة والأثر', type: 'text' },
            { key: 'fix', label: 'المعالجة والمسؤول والموعد', type: 'textarea' },
            { key: 'retest', label: 'نتيجة إعادة الاختبار', type: 'text' },
          ],
        },
      ],
    },
    {
      key: 'outcome',
      title: 'الملاحظات والعيوب المتبقية',
      fields: [
        { key: 'summary', label: 'ملخص النتائج', type: 'tally', table: 'cases', column: 'status' },
        { key: 'decision', label: 'قرار الإدارة المعنية والمبررات والملاحظات المتبقية', type: 'signoff', stage: 'accept' },
        {
          key: 'qualityRecommendation',
          label: 'توصية الجودة بشأن جاهزية الإطلاق',
          type: 'choice',
          options: ['جاهز', RETURN_FIX],
          required: true,
          half: true,
        },
        { key: 'reportRef', label: 'مرجع التقرير', type: 'text', half: true },
      ],
    },
  ],
}

const DELIVERY_STATUSES = ['مكتمل', 'غير مكتمل', 'لا ينطبق']

const handover: FormTemplate = {
  key: 'handover',
  version: 1,
  prefix: 'HND',
  title: 'نموذج تسليم المنتج التقني',
  purpose: 'توثيق تسليم الإصدار ومخرجاته ووثائقه، والتحقق بعد النشر، والقبول التشغيلي والدعم الأولي حتى إقفال الإطلاق.',
  reference: 'إجراء إطلاق وتسليم المنتجات التقنية',
  owner: OWNER,
  preparer: { label: 'تسليم الوثائق', role: 'مهندس الجودة' },
  stages: [
    {
      key: 'operations',
      label: 'القبول التشغيلي',
      role: 'مدير قسم التشغيل ودعم الأنظمة',
      approveLabel: 'قبول',
      returnLabel: RETURN_COMPLETE,
      commentLabel: 'مبررات القبول التشغيلي',
    },
    {
      key: 'business',
      label: 'استلام مخرجات الأعمال',
      role: 'الإدارة المعنية',
      approveLabel: 'استلام',
      returnLabel: RETURN_COMPLETE,
      commentLabel: 'ملاحظات الاستلام',
    },
    {
      key: 'closure',
      label: 'تنسيق التسليم والإقفال',
      role: 'مدير محفظة تقنية المعلومات',
      approveLabel: 'إقفال الإطلاق',
      returnLabel: RETURN_COMPLETE,
      commentLabel: 'مرجع قرار الإقفال والملاحظات',
    },
  ],
  sections: [
    {
      key: 'delivery',
      title: 'بيانات التسليم',
      fields: [
        { key: 'release', label: 'الإصدار المسلّم وتاريخ النشر والتسليم', type: 'text', required: true },
        { key: 'parties', label: 'الجهة المسلّمة والجهة المستلمة', type: 'text', required: true },
        { key: 'scope', label: 'نطاق التسليم ومراجع القبول والموافقات', type: 'textarea', required: true },
      ],
    },
    {
      key: 'checklist',
      title: 'قائمة التسليم',
      warning: 'تُنقل بيانات الدخول والأسرار عبر القنوات الآمنة ولا تُدرج في النموذج.',
      fields: [
        {
          key: 'checklist',
          label: 'قائمة التسليم',
          type: 'table',
          rowHeader: 'المخرج',
          fixedRows: [
            'حزمة الإصدار وسجل النشر',
            'وثيقة التصميم والتكاملات',
            'أدلة المستخدم والتشغيل والدعم',
            'نتائج الاختبار وقبول المستخدم',
            'المراقبة والنسخ الاحتياطي والاسترجاع',
            'جهات الدعم والصلاحيات اللازمة',
          ],
          note: 'حالة التسليم: مكتمل / غير مكتمل / لا ينطبق مع السبب.',
          columns: [
            { key: 'link', label: 'الرابط أو المرجع', type: 'text' },
            { key: 'status', label: 'حالة التسليم', type: 'choice', options: DELIVERY_STATUSES, required: true },
            {
              key: 'notes',
              label: 'الملاحظات أو سبب عدم الانطباق',
              type: 'text',
              requiredWhen: { column: 'status', value: 'لا ينطبق' },
            },
          ],
        },
      ],
    },
    {
      key: 'acceptance',
      title: 'القبول التشغيلي والدعم الأولي',
      fields: [
        { key: 'verification', label: 'نتيجة التحقق بعد النشر', type: 'textarea', required: true },
        { key: 'remaining', label: 'الملاحظات المتبقية والأثر والمسؤول والموعد', type: 'textarea' },
        { key: 'supportStart', label: 'بداية فترة الدعم الأولي', type: 'date', half: true },
        { key: 'supportEnd', label: 'نهاية فترة الدعم الأولي', type: 'date', half: true },
        { key: 'supportContacts', label: 'مسؤول الدعم وقنوات التواصل والتصعيد', type: 'textarea' },
        { key: 'operationsResult', label: 'نتيجة القبول التشغيلي ومبرراتها', type: 'signoff', stage: 'operations' },
        { key: 'closure', label: 'تاريخ إقفال الإطلاق ومرجع القرار', type: 'signoff', stage: 'closure' },
      ],
    },
  ],
}

export const FORM_TEMPLATES: readonly FormTemplate[] = [requirements, design, uat, handover]

/** أحدث إصدار من كل قالب (لإنشاء سجلات جديدة). */
export const latestTemplate = (key: string): FormTemplate | undefined =>
  FORM_TEMPLATES.filter((t) => t.key === key).sort((a, b) => b.version - a.version)[0]

/** القالب الذي أُنشئ به سجل محدد. */
export const templateOf = (key: string, version: number): FormTemplate | undefined =>
  FORM_TEMPLATES.find((t) => t.key === key && t.version === version)

export const latestTemplates = (): FormTemplate[] =>
  [...new Set(FORM_TEMPLATES.map((t) => t.key))].map((k) => latestTemplate(k)!)
